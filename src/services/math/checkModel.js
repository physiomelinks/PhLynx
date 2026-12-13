import { loggerMessages } from '../../utils/libcellmlLogger'
import { childElements, parseXml, removeNode, serializeXml } from '../../utils/xmlDom'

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
  const analyser = new libcellml.Analyser()
  let model = null
  try {
    model = parser.parseModel(xml)
    if (!model || parser.errorCount()) return { invalid: unique(loggerMessages(parser)), imbalances: [] }

    validator.validateModel(model)
    if (validator.errorCount()) return { invalid: unique(loggerMessages(validator)), imbalances: [] }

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
    return imbalances.length ? { invalid: [], imbalances: unique(imbalances) } : NO_FINDINGS
  } finally {
    model?.delete()
    analyser.delete()
    validator.delete()
    parser.delete()
  }
}

/** A math's equations: each top-level element of its components' math, in document order. */
const equationsOf = (doc) =>
  Array.from(doc.getElementsByTagName('*'))
    .filter((element) => element.localName === 'math')
    .flatMap((math) => childElements(math))

/**
 * Finds which equations' units don't balance, by checking each equation on its own: the Analyser reports an
 * imbalance against the component, not the equation. An equation is counted in document order, as the CellML Text
 * editor numbers its statements. An imbalance no single equation shows has `equation` null.
 *
 * @param {Object} libcellml - The libCellML instance.
 * @param {string} xml - A math as withLibraryUnits gives it.
 * @returns {Array<{ equation: number|null, imbalances: string[] }>} Only equations with imbalances; none for
 *   invalid math.
 */
export function locateImbalances(libcellml, xml) {
  const { imbalances } = checkModel(libcellml, xml)
  if (!imbalances.length) return []
  const doc = parseXml(xml)
  const count = doc ? equationsOf(doc).length : 0

  const located = []
  const unplaced = new Set(imbalances)
  for (let index = 0; index < count; index++) {
    const single = parseXml(xml)
    equationsOf(single).forEach((equation, other) => other !== index && removeNode(equation))
    const found = checkModel(libcellml, serializeXml(single)).imbalances
    if (!found.length) continue
    located.push({ equation: index, imbalances: found })
    found.forEach((description) => unplaced.delete(description))
  }
  if (unplaced.size) located.push({ equation: null, imbalances: [...unplaced] })
  return located
}
