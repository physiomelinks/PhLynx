/**
 * Evaluates a study's CellML derivations as libcuflynx does (`libcuflynx.derivations`), so a derived row carries the
 * value its inputs give. A derivation model is algebraic: each equation is `x = expression`, evaluated once in
 * dependency order. Every constant (a variable with an initial value and no equation) is an input, except the
 * derivation's `fixed_constants`, which keep their initial value; inputs are converted to the model variable's units,
 * and outputs to their parameter's.
 *
 * @typedef {{value: number, units: string}} Quantity
 */
import { unitsFactor } from '../../services/math/unitRescale'
import { childElements, parseXml } from '../xmlDom'
import { extractUnitDefinitions } from '../units'

/** One model's parse, by its CellML text. */
const models = new Map()

/**
 * Reads a derivation model: its variables and its equations.
 *
 * @param {string} cellml
 * @returns {{variables: Map<string, {units: string, initial: string|null}>, equations: Map<string, Element>,
 *   units: Map<string, Array<Object>>}}
 */
export function readDerivationModel(cellml) {
  if (!models.has(cellml)) models.set(cellml, parseModel(cellml))
  return models.get(cellml)
}

function parseModel(cellml) {
  const doc = parseXml(cellml)
  if (!doc) throw new Error('the CellML does not parse')
  const root = doc.documentElement
  if (childElements(root, 'import').length) throw new Error('PhLynx does not evaluate a derivation model that imports')
  if (childElements(root, 'connection').length) {
    throw new Error('PhLynx evaluates a derivation model of one component, or components not connected')
  }
  const variables = new Map()
  const equations = new Map()
  for (const component of childElements(root, 'component')) {
    for (const variable of childElements(component, 'variable')) {
      const name = variable.getAttribute('name')
      if (variables.has(name)) throw new Error(`'${name}' is a variable of several components; name each symbol once`)
      variables.set(name, { units: variable.getAttribute('units') ?? '', initial: variable.getAttribute('initial_value') })
    }
    for (const math of childElements(component, 'math')) {
      for (const equation of childElements(math, 'apply')) {
        const [eq, lhs, rhs, ...rest] = childElements(equation)
        if (eq?.localName !== 'eq' || lhs?.localName !== 'ci' || !rhs || rest.length) {
          throw new Error('each equation of a derivation model is `variable = expression`')
        }
        const name = lhs.textContent.trim()
        if (equations.has(name)) throw new Error(`'${name}' has two equations`)
        equations.set(name, rhs)
      }
    }
  }
  for (const name of equations.keys()) {
    if (!variables.has(name)) throw new Error(`'${name}' has an equation but is not a variable`)
    if (variables.get(name).initial !== null) throw new Error(`'${name}' has both an equation and an initial value`)
  }
  return { variables, equations, units: extractUnitDefinitions(cellml) }
}

/** The constants of a model: its variables with no equation. */
const constantsOf = (model) => [...model.variables.keys()].filter((name) => !model.equations.has(name))

/**
 * The initial value of each of a model's fixed constants.
 *
 * @param {string} cellml
 * @param {string[]} fixedConstants
 * @returns {Map<string, Quantity>}
 */
export function fixedConstantValues(cellml, fixedConstants) {
  const model = readDerivationModel(cellml)
  return new Map(
    fixedConstants.map((name) => {
      const variable = model.variables.get(name)
      if (!variable || model.equations.has(name)) {
        throw new Error(`fixed constant '${name}' is not a constant of the model`)
      }
      const value = Number(variable.initial)
      if (variable.initial === null || !Number.isFinite(value)) {
        throw new Error(`fixed constant '${name}' has no numeric initial value`)
      }
      return [name, { value, units: variable.units }]
    }),
  )
}

/**
 * The factor taking a value in `from` units to `to` units.
 *
 * @param {string} from
 * @param {string} to
 * @param {Map<string, Array<Object>>} definitions
 * @returns {number}
 */
export function factorBetween(from, to, definitions) {
  if (from === to) return 1
  const factor = unitsFactor(from, to, { from: definitions, to: definitions })
  if (!factor) throw new Error(`'${from}' and '${to}' are not units of one dimension, or one is not defined`)
  return factor.coefficient * 10 ** factor.power
}

/**
 * Evaluates a derivation model once.
 *
 * @param {string} cellml
 * @param {Map<string, Quantity>} inputs - Each a constant of the model; converted to its units.
 * @param {Map<string, string|null>} outputUnits - Each output's parameter units; null keeps the model's.
 * @param {string[]} fixedConstants - The constants that keep their initial value.
 * @param {Map<string, Array<Object>>} libraryUnits - Units the model may name but not define.
 * @returns {Map<string, number>} Each output in its parameter's units.
 */
export function evaluateCellml(cellml, inputs, outputUnits, fixedConstants, libraryUnits) {
  const model = readDerivationModel(cellml)
  const definitions = new Map([...libraryUnits, ...model.units])
  const values = new Map()
  for (const [name, { value }] of fixedConstantValues(cellml, fixedConstants)) values.set(name, value)
  for (const [symbol, { value, units }] of inputs) {
    const variable = model.variables.get(symbol)
    if (!variable || model.equations.has(symbol)) {
      throw new Error(`input '${symbol}' is not a constant of the model; an input is a constant (with an initial value)`)
    }
    values.set(symbol, value * factorBetween(units, variable.units, definitions))
  }
  const missing = constantsOf(model).filter((name) => !values.has(name))
  if (missing.length) {
    throw new Error(
      `input(s) ${missing.map((name) => `'${name}'`).join(', ')} of the model are not given; name each constant in ` +
        `the derivation's inputs or fixed_constants`,
    )
  }

  const visiting = new Set()
  const valueOf = (name) => {
    if (values.has(name)) return values.get(name)
    if (!model.equations.has(name)) throw new Error(`'${name}' is not a variable of the model`)
    if (visiting.has(name)) throw new Error(`'${name}' depends on itself; a derivation model is algebraic`)
    visiting.add(name)
    values.set(name, evaluateMath(model.equations.get(name), valueOf))
    visiting.delete(name)
    return values.get(name)
  }

  const results = new Map()
  for (const [symbol, units] of outputUnits) {
    if (!model.equations.has(symbol)) throw new Error(`output '${symbol}' is not computed by the model`)
    const value = valueOf(symbol) * (units ? factorBetween(model.variables.get(symbol).units, units, definitions) : 1)
    if (!Number.isFinite(value)) throw new Error(`output '${symbol}' is ${value}`)
    results.set(symbol, value)
  }
  return results
}

const unary = {
  exp: Math.exp,
  ln: Math.log,
  abs: Math.abs,
  floor: Math.floor,
  ceiling: Math.ceil,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  cot: (x) => 1 / Math.tan(x),
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  arcsinh: Math.asinh,
  arccosh: Math.acosh,
  arctanh: Math.atanh,
  not: (x) => Number(!x),
}

const nary = {
  plus: (args) => args.reduce((a, b) => a + b, 0),
  times: (args) => args.reduce((a, b) => a * b, 1),
  min: (args) => Math.min(...args),
  max: (args) => Math.max(...args),
  and: (args) => Number(args.every(Boolean)),
  or: (args) => Number(args.some(Boolean)),
  xor: (args) => Number(args.filter(Boolean).length % 2 === 1),
}

const binary = {
  divide: (a, b) => a / b,
  power: (a, b) => a ** b,
  rem: (a, b) => a % b,
  eq: (a, b) => Number(a === b),
  neq: (a, b) => Number(a !== b),
  lt: (a, b) => Number(a < b),
  leq: (a, b) => Number(a <= b),
  gt: (a, b) => Number(a > b),
  geq: (a, b) => Number(a >= b),
}

const constants = { pi: Math.PI, exponentiale: Math.E, true: 1, false: 0, infinity: Infinity, notanumber: NaN }

/**
 * Evaluates a MathML expression.
 *
 * @param {Element} element
 * @param {(name: string) => number} valueOf - A variable's value.
 * @returns {number}
 */
export function evaluateMath(element, valueOf) {
  const name = element.localName
  if (name === 'ci') return valueOf(element.textContent.trim())
  if (name === 'cn') return readNumber(element)
  if (name in constants) return constants[name]
  if (name === 'piecewise') {
    for (const piece of childElements(element, 'piece')) {
      const [value, condition] = childElements(piece)
      if (evaluateMath(condition, valueOf)) return evaluateMath(value, valueOf)
    }
    const otherwise = childElements(element, 'otherwise')[0]
    if (otherwise) return evaluateMath(childElements(otherwise)[0], valueOf)
    return NaN
  }
  if (name !== 'apply') throw new Error(`PhLynx does not evaluate the MathML element <${name}>`)

  const [operator, ...rest] = childElements(element)
  const op = operator.localName
  const qualifier = (tag) => rest.find((child) => child.localName === tag)
  const args = rest.filter((child) => !['degree', 'logbase'].includes(child.localName)).map((child) => evaluateMath(child, valueOf))
  if (op === 'minus') return args.length === 1 ? -args[0] : args[0] - args[1]
  if (op === 'root') {
    const degree = qualifier('degree')
    return args[0] ** (1 / (degree ? evaluateMath(childElements(degree)[0], valueOf) : 2))
  }
  if (op === 'log') {
    const base = qualifier('logbase')
    return Math.log(args[0]) / Math.log(base ? evaluateMath(childElements(base)[0], valueOf) : 10)
  }
  if (op in unary && args.length === 1) return unary[op](args[0])
  if (op in nary) return nary[op](args)
  if (op in binary && args.length === 2) return binary[op](args[0], args[1])
  throw new Error(`PhLynx does not evaluate the MathML operator <${op}> with ${args.length} argument(s)`)
}

/** A `<cn>`'s number, including `e-notation` (`<cn type="e-notation">1<sep/>3</cn>`). */
function readNumber(element) {
  const parts = Array.from(element.childNodes)
  const sep = parts.findIndex((node) => node.nodeType === 1 && node.localName === 'sep')
  const text = (nodes) => nodes.map((node) => node.textContent).join('').trim()
  const value = sep < 0 ? Number(text(parts)) : Number(`${text(parts.slice(0, sep))}e${text(parts.slice(sep + 1))}`)
  if (Number.isNaN(value)) throw new Error(`'${element.textContent}' is not a number`)
  return value
}
