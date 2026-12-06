/**
 * The components PhLynx adds to a flattened model (see generateFlattenedModel): unit conversions, multipliers, sums,
 * inspection modules, the environment and the parameter components, and the variables and connections they need.
 */

import { _libcellml } from './libcellml.js'
import {
  AFFINE_UNIT_CONVERSIONS,
  CELLML_NS,
  MATHML_NS,
  PHLYNX_GENERATED_COMPONENTS,
  STANDARD_UNITS,
} from '../constants.js'
import { getUniqueName, uniqueName } from '../identifiers'
import { portDisplayName } from '../portIdentity.js'

export function isStandardUnit(name) {
  return STANDARD_UNITS.includes(name)
}

export function isAffineUnit(name) {
  return Object.hasOwn(AFFINE_UNIT_CONVERSIONS, name)
}

/**
 * Adds a new public variable to a component.
 *
 * @param {Object} component - A libcellml Component.
 * @param {string} name
 * @param {string} units - The units' name.
 * @returns {Object} The variable, for the caller to free.
 */
function addPublicVariable(component, name, units) {
  const variable = new _libcellml.Variable()
  variable.setName(name)
  variable.setUnitsByName(units)
  variable.setInterfaceTypeByString('public')
  component.addVariable(variable)
  return variable
}

function nextAvailableVarName(component, baseName) {
  return uniqueName(baseName, (name) => {
    const variable = component.variableByName(name)
    variable?.delete()
    return variable !== null
  })
}

/**
 * Names a component after a base name, with the first suffix (`_1`, `_2`, ...) that makes it unique.
 *
 * @param {Object} model - A libcellml Model.
 * @param {string} baseName
 * @param {Set<string>} [reserved] - Names taken by components not yet in the model.
 * @returns {string}
 */
function nextAvailableComponentName(model, baseName, reserved = new Set()) {
  return uniqueName(baseName, (name) => reserved.has(name) || model.containsComponentByName(name, true))
}

/**
 * Names a component an export generates, as nextAvailableComponentName would with only these names taken. Code
 * that reads a run's results by component, such as mapInspectionModules, finds the name this way.
 *
 * @param {string} baseName - Its name in PHLYNX_GENERATED_COMPONENTS.
 * @param {Iterable<string>} takenNames - The names of the model's other components, such as its instances'.
 * @returns {string}
 */
export function generatedComponentName(baseName, takenNames) {
  return getUniqueName(baseName, new Set(takenNames))
}

/**
 * Finds a component an export generated, by its id, among a model's top-level components.
 *
 * @param {Object} model - A libcellml Model.
 * @param {{id: string}} generated - From PHLYNX_GENERATED_COMPONENTS.
 * @returns {Object|null} The component, for the caller to free.
 */
export function findGeneratedComponent(model, { id }) {
  for (let i = 0; i < model.componentCount(); i++) {
    const component = model.componentByIndex(i)
    if (component.id() === id) return component
    component.delete()
  }
  return null
}

/**
 * Creates a component an export generates, under the first free name (see nextAvailableComponentName) and with its
 * id, and adds it to the model.
 *
 * @param {Object} model - A libcellml Model.
 * @param {{name: string, id: string}} generated - From PHLYNX_GENERATED_COMPONENTS.
 * @param {Set<string>} [reserved] - Names taken by components not yet in the model.
 * @returns {Object} The component, for the caller to free.
 */
export function addGeneratedComponent(model, generated, reserved) {
  const component = new _libcellml.Component()
  component.setName(nextAvailableComponentName(model, generated.name, reserved))
  component.setId(generated.id)
  model.addComponent(component)
  return component
}

/**
 * Finds a component an export generates, or adds it (see addGeneratedComponent).
 *
 * @param {Object} model - A libcellml Model.
 * @param {{name: string, id: string}} generated - From PHLYNX_GENERATED_COMPONENTS.
 * @returns {Object} The component, for the caller to free.
 */
function findOrAddGeneratedComponent(model, generated) {
  return findGeneratedComponent(model, generated) ?? addGeneratedComponent(model, generated)
}

/**
 * Checks whether a component is one an export generated: by its id, or, in a model exported before PhLynx gave
 * them ids, by its name.
 *
 * @param {Object} component - A libcellml Component.
 * @param {{name: string, id: string}} generated - From PHLYNX_GENERATED_COMPONENTS.
 * @param {Iterable<string>} [names] - The names it may have without an id; its base name by default.
 * @returns {boolean}
 */
export function isGeneratedComponent(component, generated, names = [generated.name]) {
  const id = component?.id()
  if (id) return id === generated.id
  return !!component && [...names].includes(component.name())
}

export function sanitiseCellMLIdentifier(name) {
  let sanitised = (name ?? '').trim().replace(/[^a-zA-Z0-9_]/g, '_')
  if (!/^[a-zA-Z_]/.test(sanitised)) {
    sanitised = `_${sanitised}`
  }
  return sanitised || 'inspection_module'
}

function createAffineConversionComponent(model, v1, v2, v1CompName, v2CompName) {
  const garbageCollector = new Set()
  try {
    const units1 = v1.units()
    const units2 = v2.units()
    garbageCollector.add(units1)
    garbageCollector.add(units2)

    const u1 = units1.name()
    const u2 = units2.name()

    const conv1 = AFFINE_UNIT_CONVERSIONS[u1]
    const conv2 = AFFINE_UNIT_CONVERSIONS[u2]

    if (!conv1 && !conv2) return false

    const v1Name = v1.name()
    const v2Name = v2.name()

    let inVarCompName, inVarName, outVarCompName, outVarName
    let scale, offset, inUnitName, outUnitName

    if (conv1 && conv2) {
      if (conv1.baseUnit !== conv2.baseUnit) {
        throw new Error(
          `Cannot convert between ${u1} and ${u2}: incompatible base units (${conv1.baseUnit} vs ${conv2.baseUnit})`,
        )
      }
      inVarCompName = v1CompName
      inVarName = v1Name
      inUnitName = u1
      outVarCompName = v2CompName
      outVarName = v2Name
      outUnitName = u2
      scale = conv1.scale / conv2.scale
      offset = (conv1.offset - conv2.offset) / conv2.scale

      // Both sides share the same affine unit
      if (scale === 1 && offset === 0) {
        _libcellml.Variable.addEquivalence(v1, v2)
        return true
      }
    } else {
      const conv = conv1 ?? conv2
      // Base unit is input (computed), affine unit is output (derived display value)
      inVarCompName = conv1 ? v2CompName : v1CompName // base unit side
      inVarName = conv1 ? v2Name : v1Name
      inUnitName = conv1 ? u2 : u1
      outVarCompName = conv1 ? v1CompName : v2CompName // affine unit side
      outVarName = conv1 ? v1Name : v2Name
      outUnitName = conv1 ? u1 : u2
      scale = 1 / conv.scale
      offset = -conv.offset / conv.scale
    }

    if (!inVarName || !outVarName || !inVarCompName || !outVarCompName) {
      throw new Error(
        `Affine conversion: failed to resolve variable or component names (in: ${inVarName}@${inVarCompName}, out: ${outVarName}@${outVarCompName})`,
      )
    }

    // Get or create the single shared affine conversions component
    const convComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.affineUnitConversions)
    garbageCollector.add(convComp)

    // Create uniquely named local variables within the shared component
    const inNewName = nextAvailableVarName(convComp, inVarName)

    const inLocalVar = addPublicVariable(convComp, inNewName, inUnitName)
    garbageCollector.add(inLocalVar)

    const outNewName = nextAvailableVarName(convComp, outVarName)
    const outLocalVar = addPublicVariable(convComp, outNewName, outUnitName)
    garbageCollector.add(outLocalVar)

    const mathML = `<math xmlns="${MATHML_NS}" xmlns:cellml="${CELLML_NS}">
      <apply>
        <eq/>
        <ci>${outNewName}</ci>
        <apply>
          <plus/>
          <apply>
            <times/>
            <cn cellml:units="dimensionless">${scale}</cn>
            <ci>${inNewName}</ci>
          </apply>
          <cn cellml:units="${outUnitName}">${offset}</cn>
        </apply>
      </apply>
    </math>`

    convComp.appendMath(mathML)

    // Look up fresh references for equivalence wiring
    const freshConvComp = findGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.affineUnitConversions)
    garbageCollector.add(freshConvComp)
    const freshInLocal = freshConvComp.variableByName(inNewName)
    garbageCollector.add(freshInLocal)
    const freshOutLocal = freshConvComp.variableByName(outNewName)
    garbageCollector.add(freshOutLocal)
    const inVarComponent = model.componentByName(inVarCompName, true)
    garbageCollector.add(inVarComponent)
    const freshInVar = inVarComponent.variableByName(inVarName)
    garbageCollector.add(freshInVar)
    const outVarComponent = model.componentByName(outVarCompName, true)
    garbageCollector.add(outVarComponent)
    const freshOutVar = outVarComponent.variableByName(outVarName)
    garbageCollector.add(freshOutVar)

    _libcellml.Variable.addEquivalence(freshInLocal, freshInVar)
    _libcellml.Variable.addEquivalence(freshOutLocal, freshOutVar)
  } finally {
    garbageCollector.forEach((obj) => obj?.delete())
  }

  return true
}

/**
 * Creates (or appends to) a shared 'generated_multiplications' component that
 * scales a source variable by a constant factor.
 *
 * Generated MathML pattern:
 *   scaled_<sourceVarName> = factor * in_<sourceVarName>
 *
 * Does NOT wire the output variable to any target — the caller is responsible
 * for that, which allows the scaled output to be fed into a summation component
 * rather than directly to a target variable.
 *
 * @param {libcellml.Model}     model           - The model being built.
 * @param {libcellml.Component} sourceComp      - Component owning the variable to scale.
 * @param {string}              sourceVarName   - Name of the variable in sourceComp.
 * @param {number}              factor          - Numeric scaling factor (e.g. 2).
 * @returns {{ outputVarName: string }}         - Name of the scaled output variable
 *                                                inside 'generated_multiplications'.
 */
export function createMultiplyComponent(model, sourceComp, sourceVarName, factor) {
  const sourceVar = requireVariable(sourceComp, sourceVarName)
  // Get or create the shared multiplications component
  const mulComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.multiplications)

  // Determine units from the source variable
  const sourceUnits = sourceVar.units()
  const unitsName = sourceUnits.name() || 'dimensionless'
  sourceUnits.delete()

  // Input variable — wired to sourceComp
  const inputVarName = nextAvailableVarName(mulComp, `in_${sourceVarName}`)
  const inputVar = addPublicVariable(mulComp, inputVarName, unitsName)
  _libcellml.Variable.addEquivalence(inputVar, sourceVar)
  inputVar.delete()
  sourceVar.delete()

  // Output variable — left unwired here; caller connects it to its destination
  const outputVarName = nextAvailableVarName(mulComp, `scaled_${sourceVarName}`)
  const outputVar = addPublicVariable(mulComp, outputVarName, unitsName)
  outputVar.delete()

  // MathML: scaled_var = factor * in_var
  const mathML = `<math xmlns="${MATHML_NS}" xmlns:cellml="${CELLML_NS}">
    <apply>
      <eq/>
      <ci>${outputVarName}</ci>
      <apply>
        <times/>
        <cn cellml:units="dimensionless">${factor}</cn>
        <ci>${inputVarName}</ci>
      </apply>
    </apply>
  </math>`

  mulComp.appendMath(mathML)
  mulComp.delete()

  return { outputVarName }
}

export function createSummationComponent(model, sourceComp, sourceVarName, targetComponentVarNameMap) {
  // Looked up before anything is created, so a missing variable leaves the model as it was.
  const lookup = { referenceVar: null, termVars: [] }
  try {
    lookup.referenceVar = requireVariable(sourceComp, sourceVarName)
    for (const { component, varName } of targetComponentVarNameMap) {
      lookup.termVars.push(requireVariable(component, varName))
    }
  } catch (error) {
    lookup.referenceVar?.delete()
    lookup.termVars.forEach((variable) => variable.delete())
    throw error
  }
  const { referenceVar, termVars } = lookup

  // Create the Component
  const sumComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.summations)

  // Setup Variables
  const referenceUnits = referenceVar.units()
  const unitsName = referenceUnits.name() || 'dimensionless'
  referenceUnits.delete()

  const sumVarName = nextAvailableVarName(sumComp, `sum_of_${sourceVarName}`)
  const sumVar = addPublicVariable(sumComp, sumVarName, unitsName)
  _libcellml.Variable.addEquivalence(referenceVar, sumVar)

  // Create Input Variables in the Sum Component.
  // Every term is added, whichever side of the edge the Sum port is on and
  // whether or not the term comes through a Multiply port, as in
  // circulatory_autogen: e.g. an upstream Sum port's v_out_sum = +(sum of the
  // downstream flows).
  const addVarNames = []

  targetComponentVarNameMap.forEach(({ varName: targetVarName }, index) => {
    const localVarName = nextAvailableVarName(sumComp, `op_${targetVarName}`)
    addVarNames.push(localVarName)

    const opVar = addPublicVariable(sumComp, localVarName, unitsName)

    const tmpVar = termVars[index]
    _libcellml.Variable.addEquivalence(opVar, tmpVar)
    opVar.delete()
    tmpVar.delete()
  })

  referenceVar.delete()
  sumVar.delete()

  // Generate MathML: sum = a1 + a2 + ..., or 0 with no terms.
  let rhsMathML
  if (addVarNames.length === 0) {
    rhsMathML = `<cn cellml:units="${unitsName}">0</cn>`
  } else {
    rhsMathML = `<apply>
        <plus/>
        ${addVarNames.map((name) => `<ci>${name}</ci>`).join('\n        ')}
      </apply>`
  }

  const mathML = `<math xmlns="${MATHML_NS}" xmlns:cellml="${CELLML_NS}">
    <apply>
      <eq/>
      <ci>${sumVarName}</ci>
      ${rhsMathML}
    </apply>
  </math>`

  sumComp.appendMath(mathML)
  sumComp.delete()
}

/**
 * Creates a dedicated component — named after the user-provided inspection
 * module name — that sums or subtracts selected variables.
 *
 * @param {libcellml.Model} model
 * @param {{ name: string, units: string, variables: Array<{ nodeId: string, variableName: string, sign?: number, units?: string }> }} module
 * @param {Map<string, libcellml.Component>} nodeComponentMap - NodeID -> component
 */
export function createInspectionModuleComponent(model, module, nodeComponentMap) {
  const inspectionComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.inspectionModules)

  const unitsName = module.units || 'dimensionless'
  const sumVarName = nextAvailableVarName(inspectionComp, sanitiseCellMLIdentifier(module.name))

  const sumVar = addPublicVariable(inspectionComp, sumVarName, unitsName)
  sumVar.delete()

  const addVarNames = []
  const subVarNames = []

  for (const entry of module.variables ?? []) {
    const sourceComp = nodeComponentMap.get(entry.nodeId)
    if (!sourceComp) continue

    const sourceVar = sourceComp.variableByName(entry.variableName)
    if (!sourceVar) continue

    const localVarName = nextAvailableVarName(inspectionComp, `op_${entry.variableName}`)
    const varUnits = entry.units || unitsName
    const opUnits = model.hasUnitsByName(varUnits) || isStandardUnit(varUnits) ? varUnits : unitsName
    const opVar = addPublicVariable(inspectionComp, localVarName, opUnits)

    _libcellml.Variable.addEquivalence(opVar, sourceVar)

    opVar.delete()
    sourceVar.delete()

    if (entry.sign === -1) {
      subVarNames.push(localVarName)
    } else {
      addVarNames.push(localVarName)
    }
  }

  /** One name as itself, several as their sum. */
  const sumOf = (names) =>
    names.length === 1 ? `<ci>${names[0]}</ci>` : `<apply><plus/>${names.map((n) => `<ci>${n}</ci>`).join('')}</apply>`

  let rhsMathML
  if (addVarNames.length === 0 && subVarNames.length === 0) {
    rhsMathML = `<cn cellml:units="${unitsName}">0</cn>`
  } else if (subVarNames.length === 0) {
    rhsMathML = sumOf(addVarNames)
  } else if (addVarNames.length === 0) {
    rhsMathML = `<apply><minus/>${sumOf(subVarNames)}</apply>`
  } else {
    rhsMathML = `<apply><minus/>${sumOf(addVarNames)}${sumOf(subVarNames)}</apply>`
  }

  const mathML = `<math xmlns="${MATHML_NS}" xmlns:cellml="${CELLML_NS}">
    <apply>
      <eq/>
      <ci>${sumVarName}</ci>
      ${rhsMathML}
    </apply>
  </math>`

  inspectionComp.appendMath(mathML)
  inspectionComp.delete()
}

/**
 * Adds the `phlynx_environment` component, holding the model's variable of integration (VoI), and connects each
 * component's VoI to it. The environment's VoI takes the name and units of the first ODE's, so a model that
 * integrates over a distance in metres gets `phlynx_environment/x` in metres. A model without ODEs is algebraic: it
 * has no VoI, and so no environment. A module may already be called `phlynx_environment`, so the component takes the
 * first free name, `phlynx_environment_1` and so on, and is identified by its id, PHLYNX_ENVIRONMENT_COMPONENT_ID.
 *
 * @param {Object} model - A libcellml Model.
 * @param {Array<{component: Object, voiNames: Set<string>, hasOde: boolean}>} voiVariables - Each component's
 *   VoI names, and whether it has an ODE.
 * @throws {Error} Naming each VoI whose units are incompatible with the environment's, which would be left unconnected.
 */
export function addEnvironmentComponent(model, voiVariables) {
  const odeVoi = voiVariables
    .filter(({ hasOde }) => hasOde)
    .flatMap(({ component, voiNames }) => [...voiNames].map((name) => ({ component, name })))
    .find(({ component, name }) => component.hasVariableByName(name))
  if (!odeVoi) return

  const environmentComp = addGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.environment)
  const environmentName = environmentComp.name()

  const odeVoiVar = odeVoi.component.variableByName(odeVoi.name)
  const odeVoiUnits = odeVoiVar.units()
  const voiVar = addPublicVariable(environmentComp, odeVoi.name, odeVoiUnits.name())
  odeVoiUnits.delete()
  odeVoiVar.delete()

  const voiUnits = voiVar.units()
  const environmentVoi = `${environmentName}/${voiVar.name()} (${voiUnits.name()})`
  const incompatible = []
  for (const { component, voiNames } of voiVariables) {
    for (const name of voiNames) {
      const voiVarInComp = component.variableByName(name)
      if (!voiVarInComp) continue
      const voiVarInCompUnits = voiVarInComp.units()
      if (_libcellml.Units.compatible(voiUnits, voiVarInCompUnits)) {
        ensurePublicInterface(voiVarInComp)
        _libcellml.Variable.addEquivalence(voiVar, voiVarInComp)
      } else {
        incompatible.push(`${component.name()}.${name} (${voiVarInCompUnits.name()})`)
      }
      voiVarInCompUnits.delete()
      voiVarInComp.delete()
    }
  }

  voiUnits.delete()
  environmentComp.delete()
  voiVar.delete()

  if (incompatible.length) {
    throw new Error(`Variables of integration in units that can't join ${environmentVoi}: ${incompatible.join(', ')}.`)
  }
}

/**
 * Makes a component's variable public so it can connect to a sibling component. Math saved
 * before variables were always declared public may still have private or missing interfaces.
 *
 * @param {Object} variable - A libcellml Variable.
 */
function ensurePublicInterface(variable) {
  const interfaceType = variable.interfaceType()
  if (interfaceType === 'public' || interfaceType === 'public_and_private') return
  variable.setInterfaceTypeByString('public')
}

export function addVariableToParameterComponent(model, variable, parameterComponent, parameterData) {
  let sourceVar = parameterComponent.variableByName(parameterData.name)

  if (!sourceVar) {
    sourceVar = new _libcellml.Variable()
    sourceVar.setName(parameterData.name)
    // Ensure the initial value is explicitly set to define variable type as 'constant'.
    sourceVar.setInitialValueByString(parameterData.value)
    const matchUnits = model.unitsByName(parameterData.units)
    if (matchUnits) {
      sourceVar.setUnitsByUnits(matchUnits)
      matchUnits.delete()
    } else {
      sourceVar.setUnitsByName(parameterData.units)
    }

    sourceVar.setInterfaceTypeByString('public')
    parameterComponent.addVariable(sourceVar)
  }

  // Connect the constant parameter to the module variable.
  ensurePublicInterface(variable)
  _libcellml.Variable.addEquivalence(sourceVar, variable)

  sourceVar.delete()
}

/**
 * A component's variable, or an error naming the component, the variable and the port coupling it.
 *
 * @param {libcellml.Component} component
 * @param {string} varName
 * @param {Object} [port] - The port the variable couples through, named in the error.
 * @returns {libcellml.Variable} The caller deletes it.
 */
export function requireVariable(component, varName, port) {
  const variable = component.variableByName(varName)
  if (variable) return variable
  const portName = port ? portDisplayName(port) || varName : ''
  throw new Error(
    `Cannot connect "${component.name()}": it has no variable "${varName}"${portName ? ` (port "${portName}")` : ''}.`,
  )
}

/**
 * Equivalences two variables, through a generated conversion component when
 * their units are affine (e.g. celsius and kelvin).
 */
export function connectVariables(model, sourceComp, srcVariable, targetComp, tgtVariable) {
  const v1 = requireVariable(sourceComp, srcVariable)
  let v2
  try {
    v2 = requireVariable(targetComp, tgtVariable)
  } catch (error) {
    v1.delete()
    throw error
  }
  const handled = createAffineConversionComponent(model, v1, v2, sourceComp.name(), targetComp.name())
  if (!handled) {
    _libcellml.Variable.addEquivalence(v1, v2)
  }
  v1.delete()
  v2.delete()
}
