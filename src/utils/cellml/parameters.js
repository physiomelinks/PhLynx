/** Reading parameter values back out of a model PhLynx flattened, from the parameter components it added. */

import { _libcellml } from './libcellml.js'
import { findGeneratedComponent } from './generatedComponents.js'
import {
  GLOBAL_PARAMETER_COMPONENT_NAMES,
  INSTANCE_PARAMETER_COMPONENT_NAMES,
  PHLYNX_GENERATED_COMPONENTS,
} from '../constants.js'

/**
 * Finds a parameter component an export generated: by its id, or, in a model exported before PhLynx gave them ids,
 * by any of its names.
 *
 * @param {Object} model - A libcellml Model.
 * @param {{id: string}} generated - From PHLYNX_GENERATED_COMPONENTS.
 * @param {Iterable<string>} names - The names it may have without an id.
 * @returns {Object|null} The component, for the caller to free.
 */
function findParameterComponent(model, generated, names) {
  const byId = findGeneratedComponent(model, generated)
  if (byId) return byId
  for (const name of names) {
    const comp = model.componentByName(name, true)
    if (comp && !comp.id()) return comp
    comp?.delete()
  }
  return null
}

function collectComponentParameters(sourceComponent) {
  const byComponent = {}

  for (let i = 0; i < sourceComponent.variableCount(); i++) {
    const variable = sourceComponent.variableByIndex(i)
    const units = variable.units()
    const value = variable.initialValue()
    const equivalentCount = variable.equivalentVariableCount()

    if (equivalentCount === 0) {
      console.warn(
        `Parameter variable '${variable.name()}' has no equivalent variables. It is not connected to any component and will be ignored.`,
      )
    }

    for (let j = 0; j < equivalentCount; j++) {
      const eqVar = variable.equivalentVariable(j)
      const parentComp = eqVar.parent()
      const componentName = parentComp?.name() || ''
      const variableName = eqVar.name() || ''

      if (componentName) {
        if (!byComponent[componentName]) {
          byComponent[componentName] = []
        }
        byComponent[componentName].push({
          name: variableName,
          value,
          units: units.name(),
        })
      }

      eqVar.delete()
      parentComp?.delete()
    }

    units.delete()
    variable.delete()
  }

  return byComponent
}

export function loadParametersFromCellML(modelString) {
  const parameterData = { parameters: {}, globalParameters: [] }
  if (modelString) {
    const parser = new _libcellml.Parser(false)
    const model = parser.parseModel(modelString)

    const parameterComponent = findParameterComponent(
      model,
      PHLYNX_GENERATED_COMPONENTS.instanceParameters,
      INSTANCE_PARAMETER_COMPONENT_NAMES,
    )
    if (parameterComponent) {
      const byComponent = collectComponentParameters(parameterComponent)
      for (const [componentName, params] of Object.entries(byComponent)) {
        if (!parameterData.parameters[componentName]) {
          parameterData.parameters[componentName] = []
        }
        parameterData.parameters[componentName].push(...params)
      }
      parameterComponent.delete()
    }

    const globalParameterComponent = findParameterComponent(
      model,
      PHLYNX_GENERATED_COMPONENTS.globalParameters,
      GLOBAL_PARAMETER_COMPONENT_NAMES,
    )
    if (globalParameterComponent) {
      for (let i = 0; i < globalParameterComponent.variableCount(); i++) {
        const variable = globalParameterComponent.variableByIndex(i)
        const units = variable.units()
        parameterData.globalParameters.push({
          name: variable.name(),
          value: variable.initialValue(),
          units: units.name(),
        })
        units.delete()
        variable.delete()
      }
      globalParameterComponent.delete()
    }
    model.delete()
    parser.delete()
  }

  return parameterData
}
