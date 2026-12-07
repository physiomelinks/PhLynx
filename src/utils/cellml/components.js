/** Extracting the components of a CellML file, with the variables each one's math reads and sets. */

import { Parser as HtmlParser } from 'htmlparser2'

import { _libcellml } from './libcellml.js'
import { analyzeMathXml } from '../../services/math/analyzeMath.js'
import { ACCESS } from '../constants.js'
import { loggerMessages } from '../libcellmlLogger.js'
import { findImplicitVariables, findVoiNames, inferType, isNumericLiteral } from '../variables.js'

/**
 * Reads a model's name and top-level components from its text, as libCellML's Model.componentCount counts them:
 * imported components count, encapsulated ones (CellML 2.0 `<encapsulation>`, 1.x encapsulation groups) don't, and
 * comments are skipped. A streaming pass, which costs far less than a DOM or libCellML parse of every module.
 *
 * @param {string} xml
 * @returns {{ modelName: string, componentCount: number }}
 */
function countTopLevelComponents(xml) {
  const names = []
  const encapsulated = new Set()
  const stack = []
  let modelName = ''
  let group = null // the open 1.x group: whether it's an encapsulation, and its child components
  const parser = new HtmlParser(
    {
      onopentag(rawName, attributes) {
        const name = rawName.slice(rawName.indexOf(':') + 1)
        if (name === 'model') modelName = attributes.name ?? ''
        else if (name === 'component') names.push(attributes.name)
        else if (name === 'group') group = { isEncapsulation: false, children: [] }
        else if (name === 'relationship_ref' && group && attributes.relationship === 'encapsulation') {
          group.isEncapsulation = true
        } else if (name === 'component_ref' && stack.at(-1) === 'component_ref') {
          if (stack.includes('encapsulation')) encapsulated.add(attributes.component)
          else group?.children.push(attributes.component)
        }
        stack.push(name)
      },
      onclosetag() {
        if (stack.pop() !== 'group') return
        if (group?.isEncapsulation) group.children.forEach((child) => encapsulated.add(child))
        group = null
      },
    },
    { xmlMode: true },
  )
  parser.write(xml)
  parser.end()
  return { modelName, componentCount: names.filter((name) => !encapsulated.has(name)).length }
}

function isPossibleParameter(variable, voiNames, includeInitialised = false) {
  if (voiNames.has(variable.name)) return false
  if (!includeInitialised && variable.initialValue !== '') return false
  return true
}

/**
 * Extracts unique variable names from a CellML model/component. A variable the math computes, or a
 * DAE solves implicitly, is a `variable`; anything else is a `constant` until someone says otherwise.
 * Reads the math's analysis, not libCellML, so the library store can call it on the main thread.
 *
 * @param {string} math - A model holding one top-level component, which may encapsulate others.
 * @param {boolean} [includeInitialisedVariables]
 * @param {Map<string, string>} [defaults] - The math's values, for stored math, which holds none (libraryStore.getMathDefaults).
 * @throws {Error} When the model holds no top-level component, or more than one.
 */
export function extractVariablesFromMath(math, includeInitialisedVariables = true, defaults = new Map()) {
  const variables = []
  if (!math) return variables
  const { modelName, componentCount } = countTopLevelComponents(math)
  if (componentCount > 1) throw new Error(`More than one component detected in ${modelName || 'the model'}.`)
  if (!componentCount) throw new Error(`No component found in file.`)

  const analysis = analyzeMathXml(math)
  const roles = {
    states: new Set(analysis?.stateVariables),
    assigned: new Set(analysis?.assigned),
    voi: findVoiNames(analysis),
  }
  const initialValues = new Map(analysis?.declared.map((variable) => [variable.name, variable.initialValue]))
  const isSupplied = (name) => isNumericLiteral(initialValues.get(name)) || isNumericLiteral(defaults.get(name))
  roles.implicit = findImplicitVariables(analysis, roles, isSupplied)
  for (const variable of analysis?.declared ?? []) {
    if (!isPossibleParameter(variable, roles.voi, includeInitialisedVariables)) continue
    variables.push({
      name: variable.name,
      units: variable.units,
      value: isNumericLiteral(variable.initialValue) ? variable.initialValue : '',
      type: inferType(variable.name, roles),
      access: ACCESS,
      data_reference: 'unknown',
    })
  }
  return variables
}

export function extractComponentsFromCellmlString(cellmlString) {
  if (!cellmlString) {
    return { xml: null, errors: ['CellML string not provided'] }
  }
  const parser = new _libcellml.Parser(false)
  const model = parser.parseModel(cellmlString)

  if (!model || parser.errorCount() > 0) {
    const errors = loggerMessages(parser)
    model && model.delete()
    parser.delete()
    return { xml: null, errors }
  }

  const modelName = model.name() || 'UnnamedModel'

  const extractedComponents = []
  const printer = new _libcellml.Printer()

  if (model.componentCount() > 0) {
    for (let i = 0; i < model.componentCount(); i++) {
      const component = model.componentByIndex(i)
      const newModel = new _libcellml.Model()
      newModel.setName('PhLynxComponent')
      const compClone = component.clone()
      newModel.addComponent(compClone)

      const math = printer.printModel(newModel, false)
      extractedComponents.push({
        name: component.name(),
        math,
        variables: extractVariablesFromMath(math),
      })

      component.delete()
      compClone.delete()
      newModel.delete()
    }
    model.delete()
    parser.delete()
    printer.delete()
  } else {
    model.delete()
    parser.delete()
    printer.delete()
    return { xml: null, errors: [`No components found in '${modelName}'`] }
  }

  return { xml: extractedComponents, errors: [] }
}
