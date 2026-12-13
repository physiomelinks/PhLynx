import { loggerMessages } from '../../utils/libcellmlLogger'
import { childElements, parseXml, serializeXml } from '../../utils/xmlDom'

/** Each message once: libCellML reports a misspelt name at each place the math uses it. */
const unique = (messages) => [...new Set(messages)]

/** What checkModel finds in a math with nothing wrong. */
export const NO_FINDINGS = Object.freeze({ invalid: Object.freeze([]), imbalances: Object.freeze([]) })

/**
 * Checks a math's model, its library units added (see withLibraryUnits): whether it's valid CellML, and, if it is,
 * which equations' units don't balance. Imports nothing from the app, so the check worker can run it.
 *
 * Invalid is what the Parser and Validator report, such as a variable the math uses but doesn't declare, or a
 * units no units file defines; the export rejects such math. The Analyser's own errors (a state with no initial
 * value, a variable it can't classify) aren't reported: on its own a math lacks the values its parameter rows and
 * connections give it.
 *
 * Imbalances are equations such as `dx/dt = k*x` with k in seconds, as the Analyser reports them. That includes
 * terms that differ only in scale (ms and s), which libCellML doesn't convert inside an equation. A units the
 * Analyser can't work out, such as a power with a variable exponent, isn't reported. The Analyser checks units
 * only in valid math, so invalid math has none.
 *
 * @param {Object} libcellml - The libCellML instance.
 * @param {string} xml - A math as withLibraryUnits gives it.
 * @returns {{ invalid: string[], imbalances: string[] }} libCellML's descriptions.
 */
export function checkModel(libcellml, xml) {
  if (typeof xml !== 'string' || !xml.trim()) return NO_FINDINGS

  const parser = new libcellml.Parser(false)
  const validator = new libcellml.Validator()
  let model = null
  try {
    model = parser.parseModel(xml)
    if (!model || parser.errorCount()) return { invalid: unique(loggerMessages(parser)), imbalances: [] }

    validator.validateModel(model)
    if (validator.errorCount()) return { invalid: unique(loggerMessages(validator)), imbalances: [] }

    const imbalances = findImbalances(libcellml, model)
    return imbalances.length ? { invalid: [], imbalances: unique(imbalances) } : NO_FINDINGS
  } finally {
    model?.delete()
    validator.delete()
    parser.delete()
  }
}

/**
 * The Analyser's units imbalances in a parsed model (see checkModel for which it counts).
 *
 * @param {Object} libcellml
 * @param {Object} model - A valid libCellML Model.
 * @returns {string[]} libCellML's descriptions, each once.
 */
function findImbalances(libcellml, model) {
  const analyser = new libcellml.Analyser()
  try {
    analyser.analyseModel(model)
    const unitsRule = libcellml.Issue.ReferenceRule.ANALYSER_UNITS.value
    const warning = libcellml.Issue.Level.WARNING.value
    const imbalances = []
    for (let i = 0; i < analyser.issueCount(); i++) {
      const issue = analyser.issue(i)
      const description = issue.description()
      // "may not be equivalent": libCellML can't tell, e.g. pow(x, n) with n a variable.
      if (
        issue.referenceRule().value === unitsRule &&
        issue.level().value === warning &&
        !description.includes('may not be equivalent')
      ) {
        imbalances.push(description)
      }
      issue.delete()
    }
    return unique(imbalances)
  } finally {
    analyser.delete()
  }
}

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
const CELLML_NS = 'http://www.cellml.org/cellml/2.0#'

/**
 * Finds which equations' units don't balance: the Analyser reports an imbalance against the component, not the
 * equation. The model is parsed once, then its math is swapped for halves of its equations, searching only those with
 * an imbalance, so a few imbalances in many equations take a few checks. An equation is counted in document order, as
 * the editors number them.
 *
 * libCellML 0.7.2's Analyser crashes on some equations, such as `y = -(k*(a/b)^h)` with k in units and h a variable.
 * A crash can leave libCellML's memory corrupt, so this stops there and throws an error with `trapped` set and
 * `crashed` naming the equations it was checking; the caller gets a new libCellML instance and tries again without
 * the equation that crashes it (see locateImbalancesInBackground).
 *
 * @param {Object} libcellml - The libCellML instance.
 * @param {string} xml - A math as withLibraryUnits gives it, with one component that has math.
 * @param {Object} [options]
 * @param {number[]} [options.exclude] - Equations to leave out.
 * @param {number[]|null} [options.within] - Only these equations; all of them when null.
 * @returns {Array<{ equation: number, imbalances: string[] }>} Only equations with imbalances, in order; none for
 *   invalid math.
 * @throws {Error} With `trapped` and `crashed`, when the Analyser crashes.
 */
export function locateImbalances(libcellml, xml, { exclude = [], within = null } = {}) {
  if (typeof xml !== 'string' || !xml.trim()) return []
  const math = Array.from(parseXml(xml)?.getElementsByTagName('*') ?? []).find((element) => element.localName === 'math')
  if (!math) return []
  const componentName = math.parentNode?.getAttribute('name')
  const equations = childElements(math).map(serializeXml)
  const excluded = new Set(exclude)
  const searched = (within ?? equations.map((_, index) => index)).filter((index) => !excluded.has(index))

  const parser = new libcellml.Parser(false)
  const validator = new libcellml.Validator()
  let model = null
  let component = null
  let trapped = false
  try {
    model = parser.parseModel(xml)
    if (!model || parser.errorCount()) return []
    validator.validateModel(model)
    if (validator.errorCount()) return []
    component = model.componentByName(componentName, true)
    if (!component || !searched.length) return []

    const imbalancesIn = (indices) => {
      component.setMath(`<math xmlns="${MATHML_NS}" xmlns:cellml="${CELLML_NS}">${indices.map((index) => equations[index]).join('')}</math>`)
      try {
        return findImbalances(libcellml, model)
      } catch (error) {
        trapped = true
        throw Object.assign(new Error(`libCellML's Analyser crashed: ${error?.message ?? error}`), { trapped: true, crashed: indices })
      }
    }

    const located = []
    const search = (indices) => {
      const found = imbalancesIn(indices)
      if (!found.length) return
      if (indices.length === 1) {
        located.push({ equation: indices[0], imbalances: found })
        return
      }
      const half = Math.ceil(indices.length / 2)
      search(indices.slice(0, half))
      search(indices.slice(half))
    }
    search(searched)
    return located
  } finally {
    // After a crash, freeing may abort too; that instance is dropped anyway, so only the crash is reported.
    for (const object of [component, model, validator, parser]) {
      try {
        object?.delete()
      } catch (error) {
        if (!trapped) throw error
      }
    }
  }
}
