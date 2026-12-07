/**
 * Writing SED-ML (Level 1 Version 4) as PhLynx does: its elements, the XPaths of model variables, and line styles,
 * shared by a protocol's run and a time course's.
 */
import { buildAlgorithm, formatSedNumber } from '../simulation/sedParameters'
import { CELLML_NS, MATHML_NS, SEDML_NS } from '../../utils/constants'
import { escapeXml } from '../../utils/escape'


const LINE_THICKNESS = '1.5'

// The model language every SED-ML PhLynx writes names.
const CELLML_LANGUAGE = 'urn:sedml:language:cellml.2_0'

/**
 * Makes an XML element.
 *
 * @param {string} name
 * @param {Object} [attributes] - Values written as text; null and undefined ones are left out.
 * @param {Array<Object|null|false>|string} [children] - Elements (falsy ones left out), or the element's text.
 * @returns {{name: string, attributes: Object, children: Array|string}}
 */
export const element = (name, attributes = {}, children = []) => ({ name, attributes, children })

/**
 * Writes an element and its children, indented two spaces a level.
 *
 * @param {Object} node - From element.
 * @param {number} [depth]
 * @returns {string}
 */
export function writeElement({ name, attributes, children }, depth = 0) {
  const indent = '  '.repeat(depth)
  const written = Object.entries(attributes)
    .filter(([, value]) => value != null)
    .map(([key, value]) => ` ${key}="${escapeXml(value, { apostrophes: false })}"`)
    .join('')
  if (typeof children === 'string') return `${indent}<${name}${written}>${escapeXml(children, { apostrophes: false })}</${name}>`
  const kept = children.filter(Boolean)
  if (!kept.length) return `${indent}<${name}${written}/>`
  return [`${indent}<${name}${written}>`, ...kept.map((child) => writeElement(child, depth + 1)), `${indent}</${name}>`].join('\n')
}

/**
 * Wraps MathML content in its `<math>` element.
 *
 * @param {Object} content
 * @returns {Object}
 */
export const math = (content) => element('math', { xmlns: MATHML_NS }, [content])

/**
 * Makes MathML naming a variable.
 *
 * @param {string} id
 * @returns {Object}
 */
export const ci = (id) => element('ci', {}, id)

/**
 * Makes MathML for a number, written as the rest of the SED-ML writes them.
 *
 * @param {number} value
 * @returns {Object}
 */
export const cn = (value) => element('cn', {}, formatSedNumber(value))

/**
 * Writes the XPath of a model variable named `component/variable`, as libOpenCOR reports it.
 *
 * @param {string} name
 * @returns {string}
 */
export function writeTarget(name) {
  const separator = name.indexOf('/')
  return `/cellml:model/cellml:component[@name='${name.slice(0, separator)}']/cellml:variable[@name='${name.slice(separator + 1)}']`
}

/**
 * Writes a '#' hex colour as SED-ML has them: RRGGBB, or RRGGBBAA with its alpha, without '#'.
 *
 * @param {string} colour - '#rgb', '#rgba', '#rrggbb' or '#rrggbbaa', as resolveExperimentColour gives them.
 * @returns {string}
 */
export function writeColour(colour) {
  const digits = colour.slice(1)
  return (digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits).toUpperCase()
}

/**
 * Adds a unit to a name, as the axes show them.
 *
 * @param {string} text
 * @param {string|null|undefined} unit
 * @returns {string}
 */
export const withUnit = (text, unit) => (unit ? `${text} (${unit})` : text)

/**
 * Names a plot's y axis by what it shows: its one variable, or the plot with the unit its variables share.
 *
 * @param {string} name - The plot's.
 * @param {Array<{label: string, unit: string}>} items
 * @returns {string}
 */
export function yAxisName(name, items) {
  if (items.length === 1) return withUnit(items[0].label, items[0].unit)
  const units = [...new Set(items.map(({ unit }) => unit ?? ''))]
  return units.length === 1 ? withUnit(name, units[0]) : name
}

/**
 * Makes a line style.
 *
 * @param {string} id
 * @param {{baseStyle?: string, line: {type: string, color: string}}} options
 * @returns {Object}
 */
export const style = (id, { baseStyle, line }) =>
  element('style', { id, baseStyle }, [element('line', { type: line.type, color: line.color, thickness: LINE_THICKNESS })])

/**
 * Makes a data generator's variable.
 *
 * @param {string} id
 * @param {string} name - The model variable, `component/variable`.
 * @param {string} taskReference
 * @returns {Object}
 */
export const variable = (id, name, taskReference) => element('variable', { id, target: writeTarget(name), taskReference })

/**
 * Makes a simulation's algorithm, its solver and parameters, from the run's settings.
 *
 * @param {Object} settings - Simulation settings.
 * @returns {Object}
 */
export function algorithmElement(settings) {
  const { solver, parameters } = buildAlgorithm(settings)
  return element('algorithm', { kisaoID: solver.kisaoId }, [
    element(
      'listOfAlgorithmParameters',
      {},
      parameters.map(({ kisaoId, value }) => element('algorithmParameter', { kisaoID: kisaoId, value }))
    ),
  ])
}

/**
 * Makes a uniform time course simulation.
 *
 * @param {string} id
 * @param {{initialTime: number, outputStartTime: number, outputEndTime: number, numberOfSteps: number}} timeCourse
 * @param {Array<Object|null|false>} children - Its algorithms.
 * @returns {Object}
 */
export const timeCourseElement = (id, timeCourse, children) =>
  element(
    'uniformTimeCourse',
    {
      id,
      initialTime: formatSedNumber(timeCourse.initialTime),
      outputStartTime: formatSedNumber(timeCourse.outputStartTime),
      outputEndTime: formatSedNumber(timeCourse.outputEndTime),
      numberOfSteps: String(timeCourse.numberOfSteps),
    },
    children
  )

/**
 * Makes a report with a data set for each data generator.
 *
 * @param {Array<{id: string, name: string}>} dataGenerators
 * @returns {Object}
 */
export const reportElement = (dataGenerators) =>
  element('report', { id: 'report' }, [
    element(
      'listOfDataSets',
      {},
      dataGenerators.map(({ id, name }) => element('dataSet', { id: `ds_${id}`, label: name, dataReference: id }))
    ),
  ])

/**
 * Makes a SED-ML document running one CellML model. The lists not given are left out; with no data generators there
 * are no XPaths of model variables, so no `cellml` namespace either.
 *
 * @param {Object} options
 * @param {{id: string, source: string}} options.model
 * @param {Object[]} options.simulations
 * @param {Object[]} options.tasks
 * @param {Object[]} [options.dataGenerators]
 * @param {Object[]} [options.outputs]
 * @param {Object[]} [options.styles]
 * @returns {Object} The sedML element.
 */
export const sedmlDocument = ({ model, simulations, tasks, dataGenerators, outputs, styles }) =>
  element('sedML', { xmlns: SEDML_NS, 'xmlns:cellml': dataGenerators ? CELLML_NS : null, level: '1', version: '4' }, [
    element('listOfModels', {}, [element('model', { id: model.id, language: CELLML_LANGUAGE, source: model.source })]),
    element('listOfSimulations', {}, simulations),
    element('listOfTasks', {}, tasks),
    dataGenerators && element('listOfDataGenerators', {}, dataGenerators),
    outputs && element('listOfOutputs', {}, outputs),
    styles && element('listOfStyles', {}, styles),
  ])

// libOpenCOR's namespace, for what SED-ML has no place for, such as a time course's NLA solver.
const LIBOPENCOR_NAMESPACE = 'https://opencor.ws/libopencor'
// KINSOL, which libOpenCOR solves a model's algebraic loops with, and its parameters as libOpenCOR writes them.
const KINSOL_KISAO_ID = 'KISAO:0000282'
const KINSOL_PARAMETERS = [
  { kisaoId: 'KISAO:0000477', value: 'Dense' },
  { kisaoId: 'KISAO:0000479', value: '0' },
  { kisaoId: 'KISAO:0000480', value: '0' },
  { kisaoId: 'KISAO:0000486', value: '200' },
]

/**
 * Makes KINSOL's algorithm: a steady state's, or as `nlaAlgorithm`, a time course's for its algebraic loops, as
 * libOpenCOR writes and reads it.
 *
 * @param {'algorithm'|'nlaAlgorithm'} [name]
 * @returns {Object}
 */
export const kinsolElement = (name = 'algorithm') =>
  element(name, { xmlns: name === 'nlaAlgorithm' ? LIBOPENCOR_NAMESPACE : null, kisaoID: KINSOL_KISAO_ID }, [
    element(
      'listOfAlgorithmParameters',
      {},
      KINSOL_PARAMETERS.map(({ kisaoId, value }) => element('algorithmParameter', { kisaoID: kisaoId, value }))
    ),
  ])

/**
 * Writes a SED-ML document.
 *
 * @param {Object} document - The sedML element, from element.
 * @returns {string}
 */
export const writeDocument = (document) => `<?xml version="1.0" encoding="UTF-8"?>\n${writeElement(document)}\n`
