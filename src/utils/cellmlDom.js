/**
 * CellML helpers that work on the document alone, with no libCellML: splitting math too wide for it, ids, Celsius
 * units, and renaming a component. A worker can use them without loading libCellML.
 */

import { CELLML_NS, MATHML_NS } from './constants.js'
import { uniqueName } from './identifiers'
import { appendChildren, childElements, elementsWithId, parseXml, removeNode, serializeXml } from './xmlDom.js'

/**
 * Finds an element's attribute in the CellML namespace, such as a <cn>'s `cellml:units`. happy-dom
 * leaves prefixed attributes un-namespaced, so there it falls back to the `cellml:`-prefixed name;
 * a browser always namespaces them, so the fallback never applies.
 *
 * @param {Element} element
 * @param {string} localName - E.g. `units`.
 * @returns {Attr|null} Read or set its `value`.
 */
export function getCellmlAttributeNode(element, localName) {
  return (
    element.getAttributeNodeNS(CELLML_NS, localName) ??
    [...element.attributes].find((attr) => attr.namespaceURI === null && attr.name === `cellml:${localName}`) ??
    null
  )
}

// libcellml.js's WASM stack overflows on a <math> of several hundred equations, or an operator of a few hundred
// operands (an "index out of bounds" trap), so splitWideMath keeps both under these.
const MAX_MATH_EQUATIONS = 100
const MAX_MATH_OPERANDS = 100

// Operators whose operands can be grouped without changing the result.
const GROUPABLE_OPERATORS = new Set(['plus', 'times'])

/**
 * Splits math too wide for libcellml.js: a sum or product of more than MAX_MATH_OPERANDS operands becomes a sum of
 * sums (or product of products) in the same order, and a <math> of more than MAX_MATH_EQUATIONS equations becomes
 * several.
 *
 * @param {string} math - A component's math: one or more <math> elements.
 * @returns {string} The math split, or unchanged when within the limits or unreadable.
 */
export function splitWideMath(math) {
  // Too few elements to exceed either limit.
  if (!math || (math.match(/<[A-Za-z]/g)?.length ?? 0) <= Math.min(MAX_MATH_EQUATIONS, MAX_MATH_OPERANDS)) return math

  const doc = parseXml(`<root xmlns:cellml="${CELLML_NS}">${math}</root>`)
  if (!doc) return math
  let isChanged = false

  for (const apply of Array.from(doc.getElementsByTagNameNS(MATHML_NS, 'apply'))) {
    const [operator, ...operands] = childElements(apply)
    if (operands.length <= MAX_MATH_OPERANDS || !GROUPABLE_OPERATORS.has(operator.localName)) continue
    let groups = operands
    while (groups.length > MAX_MATH_OPERANDS) {
      const grouped = []
      for (let i = 0; i < groups.length; i += MAX_MATH_OPERANDS) {
        const group = doc.createElementNS(MATHML_NS, 'apply')
        appendChildren(group, [
          doc.createElementNS(MATHML_NS, operator.localName),
          ...groups.slice(i, i + MAX_MATH_OPERANDS),
        ])
        grouped.push(group)
      }
      groups = grouped
    }
    while (apply.firstChild) apply.removeChild(apply.firstChild)
    appendChildren(apply, [operator, ...groups])
    isChanged = true
  }

  for (const mathElement of childElements(doc.documentElement)) {
    const equations = childElements(mathElement)
    let last = mathElement
    for (let i = MAX_MATH_EQUATIONS; i < equations.length; i += MAX_MATH_EQUATIONS) {
      const next = mathElement.cloneNode(false)
      appendChildren(next, equations.slice(i, i + MAX_MATH_EQUATIONS))
      last.parentNode.insertBefore(next, last.nextSibling)
      last = next
      isChanged = true
    }
  }

  if (!isChanged) return math
  return childElements(doc.documentElement).map(serializeXml).join('\n')
}

/**
 * Rewrites a CellML string's `id` attributes for one instance, so two instances of one math don't repeat
 * them. Ids made from the component's name, as bg2cellml writes them (`main`, `main-x`), take the
 * instance's name in its place (`decay_1`, `decay_1-x`); any other id is prefixed (`decay_1-<id>`). The
 * component's id becomes the instance's name, and each named variable without an id gets `<instance>-<variable>`,
 * so annotations can point at them.
 *
 * @param {string} xmlString
 * @param {string} instanceName - A CellML identifier, so it holds no hyphen and no two instances share a prefix.
 * @param {Iterable<string>} [idVariables] - Variables of the component to give an id when they have none.
 * @returns {{ xml: string, idMap: Map<string, string>, variableIds: Map<string, string> }} The rewritten string
 *   (unchanged if it has no ids to write or doesn't parse), each old id's new one, and the component variables' ids.
 */
export function prefixIdAttributes(xmlString, instanceName, idVariables = []) {
  const wanted = new Set(idVariables)
  const unchanged = { xml: xmlString, idMap: new Map(), variableIds: new Map() }
  if (!wanted.size && !/\sid\s*=/.test(xmlString)) return unchanged

  const doc = parseXml(xmlString)
  if (!doc) return unchanged

  const component = childElements(doc.documentElement, 'component')[0] ?? null
  const elements = elementsWithId(doc)
  const componentName = component?.getAttribute('name')
  // The instance's name is the component's id, so no other element may take it.
  const renamed = (id) => {
    if (componentName && id === componentName) return instanceName
    if (componentName && id.startsWith(`${componentName}-`)) return instanceName + id.slice(componentName.length)
    return `${instanceName}-${id}`
  }
  const prefixed = (id) => `${instanceName}-${id}`
  const others = elements.filter((el) => el !== component).map((el) => el.getAttribute('id'))
  // Renaming could merge two ids, e.g. "main-x" and "x"; prefixing every id keeps them apart.
  const renames = others.map(renamed)
  const rename = new Set(renames).size === renames.length && !renames.includes(instanceName) ? renamed : prefixed

  const idMap = new Map()
  const used = new Set([instanceName])
  for (const el of elements) {
    const id = el.getAttribute('id')
    const next = el === component ? instanceName : rename(id)
    idMap.set(id, next)
    used.add(next)
    el.setAttribute('id', next)
  }
  if (component && !component.hasAttribute('id')) component.setAttribute('id', instanceName)

  const variableIds = new Map()
  for (const variable of component ? childElements(component, 'variable') : []) {
    const name = variable.getAttribute('name')
    if (!name) continue
    if (!variable.hasAttribute('id') && wanted.has(name)) {
      const id = uniqueName(`${instanceName}-${name}`, (candidate) => used.has(candidate), { start: 2 })
      used.add(id)
      variable.setAttribute('id', id)
    }
    if (variable.hasAttribute('id')) variableIds.set(name, variable.getAttribute('id'))
  }
  return { xml: serializeXml(doc), idMap, variableIds }
}

/**
 * Removes every `id` attribute from a CellML string. Units files are flattened in as they are, so two files that
 * were each given ids (`b4da55`, `b4da56`, …) would repeat them; nothing points at a units' id.
 *
 * @param {string} xmlString
 * @returns {string} The string without ids (unchanged if it has none or doesn't parse).
 */
export function stripIdAttributes(xmlString) {
  if (!/\sid\s*=/.test(xmlString)) return xmlString
  const doc = parseXml(xmlString)
  if (!doc) return xmlString
  elementsWithId(doc).forEach((el) => el.removeAttribute('id'))
  return serializeXml(doc)
}

/**
 * Post-processes a printed CellML XML string, replacing all celsius unit references
 * with 'dimensionless' and removing the celsius unit definition.
 *
 * IMPORTANT - KNOWN LIMITATION:
 * This substitution is only numerically correct when celsius variables are used
 * exclusively as differences (e.g. (TmpC - 37) / 10), where the 273.15 K offset
 * cancels between the two operands. It will produce WRONG results if celsius is
 * used in any absolute context — for example, a product like (x_per_oC * T_celsius)
 * where 5°C should be treated as 278.15 K, not 5.
 *
 * This is required as the presence of 'celsius' in a cellml model currently causes
 * web OpenCOR to crash.
 *
 */
export function stripCelsiusToArbitraryUnit(xmlString) {
  const CELSIUS_UNIT_NAME = 'celsius'

  const doc = parseXml(xmlString)
  if (!doc) {
    console.warn('stripCelsiusToArbitraryUnit: XML parse error — returning original string unchanged.')
    return xmlString
  }

  // Check celsius is actually declared in this model before doing anything.
  const unitsElements = Array.from(doc.getElementsByTagNameNS(CELLML_NS, 'units'))
  const celsiusUnitsDeclared = unitsElements.some((el) => el.getAttribute('name') === CELSIUS_UNIT_NAME)
  if (!celsiusUnitsDeclared) {
    return xmlString
  }

  // Remove the <units name="celsius"> definition.
  for (const el of unitsElements) {
    if (el.getAttribute('name') === CELSIUS_UNIT_NAME) {
      removeNode(el)
    }
  }

  // Replace units="celsius" on <variable> elements with "dimensionless".
  const variableElements = Array.from(doc.getElementsByTagNameNS(CELLML_NS, 'variable'))
  for (const el of variableElements) {
    if (el.getAttribute('units') === CELSIUS_UNIT_NAME) {
      el.setAttribute('units', 'dimensionless')
    }
  }

  // Replace cellml:units="celsius" on <cn> MathML literals with "dimensionless".
  const cnElements = Array.from(doc.getElementsByTagNameNS(MATHML_NS, 'cn'))
  for (const el of cnElements) {
    const units = getCellmlAttributeNode(el, 'units')
    if (units?.value === CELSIUS_UNIT_NAME) units.value = 'dimensionless'
  }

  return serializeXml(doc)
}

/**
 * Renames the ids that the components of several one-component models share, so one model can hold them all. The
 * first component keeps an id; a later one's becomes `<component>-<id>` (`_2`, `_3` on a clash). Ids outside the
 * component (the model's, units') are left, since only the component is combined.
 *
 * @param {string[]} componentModels - CellML models, each holding one component.
 * @returns {{ models: string[], idMaps: Map<string, string>[] }} Each model (unchanged when it needs no rename or
 *   doesn't parse), and each one's renamed ids, old to new.
 */
export function uniqueComponentIds(componentModels) {
  const used = new Set()
  const models = []
  const idMaps = []
  for (const xml of componentModels) {
    const idMap = new Map()
    const doc = /\sid\s*=/.test(xml) ? parseXml(xml) : null
    const component = doc ? (childElements(doc.documentElement, 'component')[0] ?? null) : null
    const tree = component ? [component, ...elementsWithId(component)] : []
    const elements = tree.filter((el) => el.hasAttribute('id'))
    const own = new Set(elements.map((el) => el.getAttribute('id')))
    for (const el of elements) {
      const id = el.getAttribute('id')
      if (!used.has(id)) continue
      const next = uniqueName(`${component.getAttribute('name')}-${id}`, (name) => used.has(name) || own.has(name), {
        start: 2,
      })
      idMap.set(id, next)
      el.setAttribute('id', next)
    }
    elements.forEach((el) => used.add(el.getAttribute('id')))
    models.push(idMap.size ? serializeXml(doc) : xml)
    idMaps.push(idMap)
  }
  return { models, idMaps }
}

/**
 * Renames a component in a CellML model, along with every encapsulation and connection reference to it.
 *
 * @param {string} modelString - CellML XML.
 * @param {string} fromName
 * @param {string} toName
 * @returns {string} The renamed model's XML.
 */
export function renameModelComponent(modelString, fromName, toName) {
  const doc = parseXml(modelString)
  if (!doc) return modelString
  const renameAttribute = (tagName, attribute) => {
    Array.from(doc.getElementsByTagNameNS(CELLML_NS, tagName)).forEach((el) => {
      if (el.getAttribute(attribute) === fromName) el.setAttribute(attribute, toName)
    })
  }
  renameAttribute('component', 'name')
  renameAttribute('component_ref', 'component')
  renameAttribute('map_components', 'component_1')
  renameAttribute('map_components', 'component_2')
  renameAttribute('connection', 'component_1')
  renameAttribute('connection', 'component_2')
  return serializeXml(doc)
}

/**
 * Renames a component in a CellML text layout, so its comments still match it after a rename.
 *
 * @param {import('cellml-text-editor').TextLayout | null} layout
 * @param {string} fromName
 * @param {string} toName
 * @returns {import('cellml-text-editor').TextLayout | null} A renamed copy, or the layout unchanged when empty.
 */
export function renameLayoutComponent(layout, fromName, toName) {
  if (!layout) return layout
  const rename = (item) => (item.name === fromName ? { ...item, name: toName } : item)
  return {
    ...layout,
    components: layout.components.map(rename),
    ...(layout.model && {
      model: {
        ...layout.model,
        blocks: layout.model.blocks.map((block) => (block.kind === 'comp' ? rename(block) : block)),
      },
    }),
  }
}
