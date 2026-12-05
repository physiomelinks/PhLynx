import { findImplicitVariables, findVoiNames, inferType, isEmpty, isNumericLiteral } from './variables.js'
import { Parser as HtmlParser } from 'htmlparser2'
import { analyzeMathXml } from '../services/math/analyzeMath.js'
import { resolveBoundaryValues, storeOptions } from '../services/export/boundaryValues.js'
import { dropDrivenStates } from '../services/math/dropDrivenStates.js'
import { couplingConflicts, multiplyFactor, variableTypes } from './multiport.js'
import { couplingUnitConflicts } from './couplingUnits.js'
import { portDisplayName } from './portIdentity.js'
import { appendChildren, childElements, elementsWithId, parseXml, removeNode, tryParseXml } from './xmlDom.js'
import {
  STANDARD_UNITS,
  AFFINE_UNIT_CONVERSIONS,
  CELLML_NS,
  MATHML_NS,
  PHLYNX_ENVIRONMENT_COMPONENT_ID,
  PHLYNX_GENERATED_COMPONENTS,
  INSTANCE_PARAMETER_COMPONENT_NAMES,
  GLOBAL_PARAMETER_COMPONENT_NAMES,
} from './constants.js'

let _libcellml = null
let libcellmlLoading = null

/**
 * Binds the libCellML instance the synchronous functions here use.
 *
 * @param {Object} instance - A loaded libCellML module.
 */
export function initLibCellML(instance) {
  _libcellml = instance
  libcellmlLoading = Promise.resolve(instance)
}

/**
 * Loads libCellML on first call and binds it with initLibCellML; later calls share that load, and a failed load is
 * tried again. Resolves at once with an instance already bound (tests bind one directly).
 *
 * @returns {Promise<Object>} The libCellML module.
 */
export function loadLibCellML() {
  libcellmlLoading ??= Promise.all([import('libcellml.js/libcellml.js'), import('libcellml.js/libcellml.wasm?url')])
    .then(([{ default: createLibCellML }, { default: wasmUrl }]) => createLibCellML({ locateFile: () => wasmUrl }))
    .then(
      (instance) => {
        initLibCellML(instance)
        return instance
      },
      (error) => {
        libcellmlLoading = null
        throw error
      }
    )
  return libcellmlLoading
}

/**
 * The libCellML instance initLibCellML bound.
 *
 * @returns {Object}
 * @throws {Error} When libCellML is not ready yet.
 */
export function getLibCellML() {
  if (!_libcellml) throw new Error("LibCellML is not ready or hasn't been initialized.")
  return _libcellml
}

export { loggerMessages } from './libcellmlLogger.js'

export function extractParametersFromCellML(cellmlString, filename) {
  const model = parseXml(cellmlString)?.getElementsByTagName('model')[0]
  if (!model) return []

  const params = []
  for (const node of childElements(model, 'component')) {
    for (const variable of node.getElementsByTagName('variable')) {
      const initialValue = variable.getAttribute('initial_value')
      if (!initialValue || isNaN(parseFloat(initialValue))) continue
      params.push({
        variable_name: variable.getAttribute('name'),
        units: variable.getAttribute('units'),
        value: initialValue,
        data_reference: filename,
      })
    }
  }
  return params
}

export function inferPrimaryComponentName(cellmlString) {
  const model = parseXml(cellmlString)?.getElementsByTagName('model')[0]
  if (!model) return null
  const [component] = childElements(model, 'component')
  return component ? component.getAttribute('name') : null
}

export function inferComponentNameFromConnections(cellmlString, paramsComponentName) {
  const doc = parseXml(cellmlString)
  if (!doc) return null

  // CellML 2.0: component names on <map_components> child of <connection>
  for (const mapComponents of doc.getElementsByTagName('map_components')) {
    const c1 = mapComponents.getAttribute('component_1')
    const c2 = mapComponents.getAttribute('component_2')
    if (c2 === paramsComponentName) return c1
    if (c1 === paramsComponentName) return c2
  }

  // CellML 1.x: component names directly on <connection>
  for (const connection of doc.getElementsByTagName('connection')) {
    const c1 = connection.getAttribute('component_1')
    const c2 = connection.getAttribute('component_2')
    if (c2 === paramsComponentName) return c1
    if (c1 === paramsComponentName) return c2
  }

  return null
}

const ENCAPSULATION_OR_GROUP_PATTERN = /<(?:\w+:)?(?:encapsulation|relationship_ref)\b/
const ENCAPSULATION_PATTERN = /<(?:\w+:)?encapsulation\b|<(?:\w+:)?relationship_ref\b[^>]*\brelationship\s*=\s*["']encapsulation["']/
const CONTAINMENT_PATTERN = /<(?:\w+:)?relationship_ref\b[^>]*\brelationship\s*=\s*["']containment["']/

/**
 * Moves every encapsulated component to the top level, deepest first, so each one imports as its
 * own module and its parent keeps only its own math. Connections are kept, so parent-child
 * connections become ordinary ones. A model with no encapsulation comes back unchanged. So does
 * one libCellML can't hoist (it throws, or the model parses with errors, which the import then
 * reports), flagged `hoistFailed` when it has encapsulation.
 *
 * @param {string} cellmlString - Raw CellML XML string.
 * @returns {{cellml: string, hoisted: string[], ignoredContainment: boolean, hoistFailed: boolean}}
 *   The CellML to import, the components moved, whether it has CellML 1.x containment groups
 *   (ignored), and whether its encapsulation was left in place.
 */
export function hoistEncapsulatedComponents(cellmlString) {
  if (!cellmlString || !ENCAPSULATION_OR_GROUP_PATTERN.test(cellmlString)) {
    return { cellml: cellmlString, hoisted: [], ignoredContainment: false, hoistFailed: false }
  }
  const ignoredContainment = CONTAINMENT_PATTERN.test(cellmlString)
  const failed = (reason) => {
    const hoistFailed = ENCAPSULATION_PATTERN.test(cellmlString)
    if (hoistFailed) console.warn(`[hoistEncapsulatedComponents] Encapsulation left in place: ${reason}`)
    return { cellml: cellmlString, hoisted: [], ignoredContainment, hoistFailed }
  }

  const parser = new _libcellml.Parser(false)
  let model = null
  // Every component, each child before its parent.
  const components = []
  try {
    model = parser.parseModel(cellmlString)
    if (parser.errorCount() > 0) return failed(`${parser.errorCount()} libCellML parser issue(s).`)

    const collect = (component) => {
      for (let i = 0; i < component.componentCount(); i++) collect(component.componentByIndex(i))
      components.push(component)
    }
    for (let i = 0; i < model.componentCount(); i++) collect(model.componentByIndex(i))

    const hoisted = []
    for (const parent of components) {
      while (parent.componentCount() > 0) {
        const child = parent.takeComponentByIndex(0)
        hoisted.push(child.name())
        model.addComponent(child)
        child.delete()
      }
    }
    if (hoisted.length === 0) return { cellml: cellmlString, hoisted, ignoredContainment, hoistFailed: false }
    if (!model.fixVariableInterfaces()) return failed('the variable interfaces could not be fixed.')

    const printer = new _libcellml.Printer()
    try {
      return { cellml: printer.printModel(model, false), hoisted, ignoredContainment, hoistFailed: false }
    } finally {
      printer.delete()
    }
  } catch (error) {
    return failed(error?.message ?? String(error))
  } finally {
    components.forEach((component) => component.delete())
    model?.delete()
    parser.delete()
  }
}

/**
 * Parses a CellML file once and extracts both component and units data.
 *
 * @param {string} cellmlString - Raw CellML XML string.
 */
export function processCellMLData(cellmlString) {
  const parser = new _libcellml.Parser(false)
  let model = null

  // --- Parse ---
  try {
    model = parser.parseModel(cellmlString)
  } catch (err) {
    parser.delete()
    return {
      type: 'parser',
      issues: [{ description: 'Failed to parse model. Reason: ' + err.message }],
    }
  }

  if (parser.errorCount()) {
    const issues = []
    for (let i = 0; i < parser.errorCount(); i++) {
      const e = parser.error(i)
      issues.push({ description: e.description() })
      e.delete()
    }
    parser.delete()
    model.delete()
    return { type: 'parser', issues }
  }

  parser.delete()

  // --- Extract components ---
  const components = extractComponentsFromCellmlString(cellmlString)

  // --- Extract units into a stripped model ---
  const unitsModel = new _libcellml.Model()

  // Once only, so a units file that went through here, e.g. one an OMEX export wrote, keeps its name.
  const UNITS_PREFIX = 'OnlyUnitsFrom_'
  unitsModel.setName(model.name().startsWith(UNITS_PREFIX) ? model.name() : UNITS_PREFIX + model.name())
  let unitsCount = 0
  for (let i = 0; i < model.unitsCount(); i++) {
    const units = model.unitsByIndex(i)
    // An imported units is a placeholder for a file the library cannot open; the generator finds
    // those units by name instead. inlineUnitsImports replaces them first where it can.
    if (units.isImport()) {
      units.delete()
      continue
    }
    unitsCount++
    const cloned = units.clone()
    unitsModel.addUnits(cloned)
    units.delete()
    cloned.delete()
  }

  const printer = new _libcellml.Printer()
  const unitsModelString = printer.printModel(unitsModel, false)

  model.delete()
  unitsModel.delete()
  printer.delete()

  return {
    type: 'success',
    components: components.xml,
    units: {
      model: unitsModelString,
      count: unitsCount,
    },
  }
}

export function isCellML(content) {
  if (!_libcellml) {
    throw new Error("LibCellML is not ready or hasn't been initialized.")
  }
  let parser = new _libcellml.Parser(false)
  let model = null
  try {
    model = parser.parseModel(content)
  } catch (err) {
    parser.delete()
    return false
  }
  const errorCount = parser.errorCount()
  const isValid = model !== null && errorCount === 0

  parser.delete()
  model.delete()

  return isValid
}

function isStandardUnit(name) {
  return STANDARD_UNITS.includes(name)
}

function isAffineUnit(name) {
  return name in AFFINE_UNIT_CONVERSIONS
}

function nextAvailableVarName(component, baseName) {
  let candidateName = baseName
  let index = 1
  let currentCandidate = component.variableByName(candidateName)
  while (currentCandidate !== null) {
    candidateName = `${baseName}_${index}`
    index++
    currentCandidate.delete()
    currentCandidate = component.variableByName(candidateName)
  }
  return candidateName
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
  let candidateName = baseName
  for (let index = 1; reserved.has(candidateName) || model.containsComponentByName(candidateName, true); index++) {
    candidateName = `${baseName}_${index}`
  }
  return candidateName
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
  const taken = new Set(takenNames)
  let candidateName = baseName
  for (let index = 1; taken.has(candidateName); index++) candidateName = `${baseName}_${index}`
  return candidateName
}

/**
 * Finds a component an export generated, by its id, among a model's top-level components.
 *
 * @param {Object} model - A libcellml Model.
 * @param {{id: string}} generated - From PHLYNX_GENERATED_COMPONENTS.
 * @returns {Object|null} The component, for the caller to free.
 */
function findGeneratedComponent(model, { id }) {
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
function addGeneratedComponent(model, generated, reserved) {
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
function isGeneratedComponent(component, generated, names = [generated.name]) {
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
          `Cannot convert between ${u1} and ${u2}: incompatible base units (${conv1.baseUnit} vs ${conv2.baseUnit})`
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
        `Affine conversion: failed to resolve variable or component names (in: ${inVarName}@${inVarCompName}, out: ${outVarName}@${outVarCompName})`
      )
    }

    // Get or create the single shared affine conversions component
    const convComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.affineUnitConversions)
    garbageCollector.add(convComp)

    // Create uniquely named local variables within the shared component
    const inNewName = nextAvailableVarName(convComp, inVarName)

    const inLocalVar = new _libcellml.Variable()
    garbageCollector.add(inLocalVar)
    inLocalVar.setName(inNewName)
    inLocalVar.setUnitsByName(inUnitName)
    inLocalVar.setInterfaceTypeByString('public')
    convComp.addVariable(inLocalVar)

    const outNewName = nextAvailableVarName(convComp, outVarName)
    const outLocalVar = new _libcellml.Variable()
    garbageCollector.add(outLocalVar)
    outLocalVar.setName(outNewName)
    outLocalVar.setUnitsByName(outUnitName)
    outLocalVar.setInterfaceTypeByString('public')
    convComp.addVariable(outLocalVar)

    const mathML = `<math xmlns="http://www.w3.org/1998/Math/MathML" xmlns:cellml="http://www.cellml.org/cellml/2.0#">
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
    outLocalVar.delete()
    convComp.delete()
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
function createMultiplyComponent(model, sourceComp, sourceVarName, factor) {
  const sourceVar = requireVariable(sourceComp, sourceVarName)
  // Get or create the shared multiplications component
  const mulComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.multiplications)

  // Determine units from the source variable
  const sourceUnits = sourceVar.units()
  const unitsName = sourceUnits.name() || 'dimensionless'
  sourceUnits.delete()

  // Input variable — wired to sourceComp
  const inputVarName = nextAvailableVarName(mulComp, `in_${sourceVarName}`)
  const inputVar = new _libcellml.Variable()
  inputVar.setName(inputVarName)
  inputVar.setUnitsByName(unitsName)
  inputVar.setInterfaceTypeByString('public')
  mulComp.addVariable(inputVar)
  _libcellml.Variable.addEquivalence(inputVar, sourceVar)
  inputVar.delete()
  sourceVar.delete()

  // Output variable — left unwired here; caller connects it to its destination
  const outputVarName = nextAvailableVarName(mulComp, `scaled_${sourceVarName}`)
  const outputVar = new _libcellml.Variable()
  outputVar.setName(outputVarName)
  outputVar.setUnitsByName(unitsName)
  outputVar.setInterfaceTypeByString('public')
  mulComp.addVariable(outputVar)
  outputVar.delete()

  // MathML: scaled_var = factor * in_var
  const mathML = `<math xmlns="http://www.w3.org/1998/Math/MathML" xmlns:cellml="http://www.cellml.org/cellml/2.0#">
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

function createSummationComponent(model, sourceComp, sourceVarName, targetComponentVarNameMap) {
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
  const sumVar = new _libcellml.Variable()
  sumVar.setName(sumVarName)
  sumVar.setUnitsByName(unitsName)
  sumVar.setInterfaceTypeByString('public')
  sumComp.addVariable(sumVar)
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

    const opVar = new _libcellml.Variable()
    opVar.setName(localVarName)
    opVar.setUnitsByName(unitsName)
    opVar.setInterfaceTypeByString('public')
    sumComp.addVariable(opVar)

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

  const mathML = `<math xmlns="http://www.w3.org/1998/Math/MathML" xmlns:cellml="http://www.cellml.org/cellml/2.0#">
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
function createInspectionModuleComponent(model, module, nodeComponentMap) {
  const inspectionComp = findOrAddGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.inspectionModules)

  const unitsName = module.units || 'dimensionless'
  const sumVarName = nextAvailableVarName(inspectionComp, sanitiseCellMLIdentifier(module.name))

  const sumVar = new _libcellml.Variable()
  sumVar.setName(sumVarName)
  sumVar.setUnitsByName(unitsName)
  sumVar.setInterfaceTypeByString('public')
  inspectionComp.addVariable(sumVar)
  sumVar.delete()

  const addVarNames = []
  const subVarNames = []

  for (const entry of module.variables ?? []) {
    const sourceComp = nodeComponentMap.get(entry.nodeId)
    if (!sourceComp) continue

    const sourceVar = sourceComp.variableByName(entry.variableName)
    if (!sourceVar) continue

    const localVarName = nextAvailableVarName(inspectionComp, `op_${entry.variableName}`)
    const opVar = new _libcellml.Variable()
    opVar.setName(localVarName)
    const varUnits = entry.units || unitsName
    opVar.setUnitsByName(model.hasUnitsByName(varUnits) || isStandardUnit(varUnits) ? varUnits : unitsName)
    opVar.setInterfaceTypeByString('public')
    inspectionComp.addVariable(opVar)

    _libcellml.Variable.addEquivalence(opVar, sourceVar)

    opVar.delete()
    sourceVar.delete()

    if (entry.sign === -1) {
      subVarNames.push(localVarName)
    } else {
      addVarNames.push(localVarName)
    }
  }

  let rhsMathML
  if (addVarNames.length === 0 && subVarNames.length === 0) {
    rhsMathML = `<cn cellml:units="${unitsName}">0</cn>`
  } else if (subVarNames.length === 0) {
    rhsMathML =
      addVarNames.length === 1
        ? `<ci>${addVarNames[0]}</ci>`
        : `<apply><plus/>${addVarNames.map((n) => `<ci>${n}</ci>`).join('')}</apply>`
  } else if (addVarNames.length === 0) {
    const subSum =
      subVarNames.length === 1
        ? `<ci>${subVarNames[0]}</ci>`
        : `<apply><plus/>${subVarNames.map((n) => `<ci>${n}</ci>`).join('')}</apply>`
    rhsMathML = `<apply><minus/>${subSum}</apply>`
  } else {
    const addsPart =
      addVarNames.length === 1
        ? `<ci>${addVarNames[0]}</ci>`
        : `<apply><plus/>${addVarNames.map((n) => `<ci>${n}</ci>`).join('')}</apply>`
    const subsPart =
      subVarNames.length === 1
        ? `<ci>${subVarNames[0]}</ci>`
        : `<apply><plus/>${subVarNames.map((n) => `<ci>${n}</ci>`).join('')}</apply>`
    rhsMathML = `<apply><minus/>${addsPart}${subsPart}</apply>`
  }

  const mathML = `<math xmlns="http://www.w3.org/1998/Math/MathML" xmlns:cellml="http://www.cellml.org/cellml/2.0#">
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

function extractUnitsFromMath(multiBlockMathString) {
  const wrappedString = `<root>${multiBlockMathString}</root>`

  // Parse the XML String
  const { doc, error } = tryParseXml(wrappedString)

  // Check for parsing errors (optional safety)
  if (!doc) {
    console.error('XML Parse Error:', error)
    throw new Error('XML Parse Error:', error)
  }

  // Find all <cn> elements
  // We use getElementsByTagNameNS to be strictly safe,
  // ensuring we only get MathML <cn> tags, not other tags named 'cn'.
  const cnElements = doc.getElementsByTagNameNS(MATHML_NS, 'cn')

  // Extract Unique Units
  const foundUnits = new Set()

  for (const cn of cnElements) {
    const unitName = getCellmlAttributeNode(cn, 'units')?.value

    if (unitName) {
      foundUnits.add(unitName)
    }
  }

  return Array.from(foundUnits)
}

function handleLoggerErrors(logger, headerMessage, dontThrow = false) {
  const errMessages = [headerMessage]
  console.log(headerMessage)
  for (let i = 0; i < logger.errorCount(); i++) {
    const error = logger.error(i)
    console.log(`[${i + 1}]: ${error.description()}`)
    if (!dontThrow) {
      errMessages.push(`[${i + 1}]: ${error.description()}`)
    }
    error.delete()
  }
  if (!dontThrow) {
    throw new Error(errMessages.join('\n'))
  }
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
function addEnvironmentComponent(model, voiVariables) {
  const odeVoi = voiVariables
    .filter(({ hasOde }) => hasOde)
    .flatMap(({ component, voiNames }) => [...voiNames].map((name) => ({ component, name })))
    .find(({ component, name }) => component.hasVariableByName(name))
  if (!odeVoi) return

  const environmentComp = addGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.environment)
  const environmentName = environmentComp.name()

  const odeVoiVar = odeVoi.component.variableByName(odeVoi.name)
  const odeVoiUnits = odeVoiVar.units()
  const voiVar = new _libcellml.Variable()
  voiVar.setName(odeVoi.name)
  voiVar.setUnitsByName(odeVoiUnits.name())
  voiVar.setInterfaceTypeByString('public')
  environmentComp.addVariable(voiVar)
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
        appendChildren(group, [doc.createElementNS(MATHML_NS, operator.localName), ...groups.slice(i, i + MAX_MATH_OPERANDS)])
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
  const serializer = new XMLSerializer()
  return childElements(doc.documentElement).map((element) => serializer.serializeToString(element)).join('\n')
}

/**
 * Splits the math of each of a libcellml model's components, nested ones included, that is too wide for libcellml.js
 * (see splitWideMath).
 *
 * @param {Object} parent - A libcellml Model or Component.
 */
function splitWideComponentMath(parent) {
  for (let i = 0; i < parent.componentCount(); i++) {
    const component = parent.componentByIndex(i)
    const math = component.math()
    const split = splitWideMath(math)
    if (split !== math) component.setMath(split)
    splitWideComponentMath(component)
    component.delete()
  }
}

function prioritizeEnvironmentComponent(xmlString) {
  const { doc, error } = tryParseXml(xmlString)

  // Check for parse errors.
  if (!doc) {
    console.error('XML Parse Error during reordering:', error)
    return xmlString // Return original if parsing fails
  }

  // Get the Model element
  const model = doc.getElementsByTagNameNS(CELLML_NS, 'model')[0]
  if (!model) return xmlString

  // Find the environment component PhLynx added.
  const components = Array.from(doc.getElementsByTagNameNS(CELLML_NS, 'component'))

  const envComp = components.find((c) => c.getAttribute('id') === PHLYNX_ENVIRONMENT_COMPONENT_ID)

  // Move it to be the first component child of model.
  if (envComp) {
    const firstOtherComp = components.find((c) => c !== envComp)
    if (firstOtherComp) {
      model.insertBefore(envComp, firstOtherComp)
    }
  }

  // Serialize back to string.
  const serializer = new XMLSerializer()
  const updatedXmlString = serializer.serializeToString(doc)

  // Pretty print using libCellML to ensure valid formatting.
  const parserCellML = new _libcellml.Parser(true)
  const modelCheck = parserCellML.parseModel(updatedXmlString)
  const printerCellML = new _libcellml.Printer()
  const finalXmlString = printerCellML.printModel(modelCheck, false)

  parserCellML.delete()
  modelCheck.delete()
  printerCellML.delete()

  return finalXmlString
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

/**
 * Joins the first items of a list for an error message, saying how many more there are.
 *
 * @param {string[]} items
 * @param {number} max - How many to show.
 * @param {string} [separator=', ']
 * @returns {string} e.g. `a, b and 3 more`.
 */
function listWithMore(items, max, separator = ', ') {
  const more = items.length > max ? ` and ${items.length - max} more` : ''
  return `${items.slice(0, max).join(separator)}${more}`
}

/**
 * Names the instance constants of a flattened model's one parameter list. A constant keeps its own name while no other
 * takes it; otherwise each of those that would share a name takes its instance's, `<instance>_<name>`, so no two share
 * one value.
 *
 * @param {Array<{instance: string, name: string}>} constants - Each instance's constant, once.
 * @returns {string[]} Each constant's parameter name, in order.
 * @throws {Error} When constants already named by their instances would still share a name.
 */
export function instanceParameterNames(constants) {
  const named = constants.map(({ instance, name }) => ({ instance, name, own: name, qualified: `${instance}_${name}` }))
  for (;;) {
    const byName = new Map()
    for (const entry of named) byName.set(entry.own, [...(byName.get(entry.own) ?? []), entry])
    const clashes = [...byName].filter(([, entries]) => entries.length > 1)
    if (!clashes.length) return named.map((entry) => entry.own)
    for (const [name, entries] of clashes) {
      const unqualified = entries.filter((entry) => entry.own !== entry.qualified)
      if (!unqualified.length) {
        const listed = entries.map((entry) => `${entry.instance}.${entry.name}`).join(' and ')
        throw new Error(`${listed} would both be instance_parameters/${name}: rename one instance or variable.`)
      }
      unqualified.forEach((entry) => (entry.own = entry.qualified))
    }
  }
}

/** A node's variable, as a key. */
const mappingKeyOf = (nodeId, name) => `${nodeId}::${name}`

function addVariableToParameterComponent(model, variable, parameterComponent, parameterData) {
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
  const rename =
    new Set(renames).size === renames.length && !renames.includes(instanceName) ? renamed : prefixed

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
      let id = `${instanceName}-${name}`
      for (let n = 2; used.has(id); n++) id = `${instanceName}-${name}_${n}`
      used.add(id)
      variable.setAttribute('id', id)
    }
    if (variable.hasAttribute('id')) variableIds.set(name, variable.getAttribute('id'))
  }
  return { xml: new XMLSerializer().serializeToString(doc), idMap, variableIds }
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
  return new XMLSerializer().serializeToString(doc)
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

  const serializer = new XMLSerializer()
  return serializer.serializeToString(doc)
}

/**
 * A component's variable, or an error naming the component, the variable and the port coupling it.
 *
 * @param {libcellml.Component} component
 * @param {string} varName
 * @param {Object} [port] - The port the variable couples through, named in the error.
 * @returns {libcellml.Variable} The caller deletes it.
 */
function requireVariable(component, varName, port) {
  const variable = component.variableByName(varName)
  if (variable) return variable
  const portName = port ? portDisplayName(port) || varName : ''
  throw new Error(
    `Cannot connect "${component.name()}": it has no variable "${varName}"${portName ? ` (port "${portName}")` : ''}.`
  )
}

/**
 * Equivalences two variables, through a generated conversion component when
 * their units are affine (e.g. celsius and kelvin).
 */
function connectVariables(model, sourceComp, srcVariable, targetComp, tgtVariable) {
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

/**
 * Builds a single flattened CellML model from the workspace graph.
 *
 * @param {Array} nodes - VueFlow nodes. Each node.data must include:
 *   { name, mathRef, variables }, where mathRef ('componentFile:componentName')
 *   is looked up in libraryStore.availableMath to get the raw CellML XML string
 *   for a standalone single-component model (see extractComponentsFromCellmlString).
 * @param {Array} edges - VueFlow edges. Each edge has { source, target, data: { couplings } },
 *   where source/target are node ids (there is no edge.sourceNode/edge.targetNode) and
 *   couplings are the pre-resolved port-label pairings produced by resolvePortCouplings.
 * @param {object} libraryStore - Pinia library store, providing availableMath (Map<mathRef, xmlString>),
 *   availableUnits (Array<{ componentFile, model }>), and getGlobalConstant(name).
 * @param {Array} inspectionModules - Records from useInspectionModuleStore().modules, each
 *   { name, units, variables: [{ nodeId, variableName, ... }] }. Each becomes its own generated
 *   component summing the selected variables — see createInspectionModuleComponent.
 * @param {object} [options]
 * @param {boolean} [options.check=true] - Validates and analyses the result, throwing on errors. Most of the
 *   time on large models; a simulator that checks the model itself can skip it.
 * @param {boolean} [options.allowBcOnly=false] - Builds boundary conditions coupled only to each other from their own
 *   values, for a scope that cut them off from what computes them, rather than throwing.
 * @param {Map} [options.exportedIds] - Filled with each node id's `{ componentId, variableIds }`: the ids its
 *   component and variables have in the model. A variable its math's sidecar annotates always has one.
 * @param {Map} [options.instanceSources] - Filled with each node id's `{ mathRef, name, xml }`: its math as this
 *   instance uses it, before its ids are prefixed (see buildModularModel).
 */
export function generateFlattenedModel(
  nodes,
  edges,
  libraryStore,
  inspectionModules = [],
  { check = true, allowBcOnly = false, exportedIds = null, instanceSources = null } = {}
) {
  const appVersion = __APP_VERSION__ || '0.0.0'

  // Initialize core objects
  const model = new _libcellml.Model()
  model.setName(`PhLynxGenerated_v${appVersion}`.replaceAll('.', '_'))

  const printer = new _libcellml.Printer()
  const validator = new _libcellml.Validator()
  const parser = new _libcellml.Parser(false)
  const importer = new _libcellml.Importer(true)
  const analyser = new _libcellml.Analyser()
  let globalParameterComponent = null
  let parameterComponent = null

  // --- Helper State ---
  const modelCache = new Map() // Key: mathRef,        Value: libcellml.Model
  const nodeComponentMap = new Map() // Key: NodeID,         Value: libcellml.Component
  const unitsLibraryCache = new Map() // Key: componentFile,  Value: libcellml.Model
  const unitsImportSourceMap = new Map() // Key: componentFile,  Value: libcellml.ImportSource

  const unresolvedUnits = new Map() // Key: unitsName,      Value: Set of what uses them
  let mulComp = null // generated_multiplications, kept until Pass 2 sums the outputs it holds

  /**
   * Imports a units definition from the library's units files, unless the model has it or it is standard.
   *
   * @param {string} unitsName
   * @param {string} usedBy - What uses them, such as `component.variable`, named if no units file defines them.
   */
  const ensureUnitImported = (unitsName, usedBy) => {
    // Safety Checks
    if (!unitsName) return

    if (model.hasUnitsByName(unitsName) || isStandardUnit(unitsName)) return

    // Mask affine units from the validator using the base unit they're offset from
    if (isAffineUnit(unitsName)) {
      const { baseUnit } = AFFINE_UNIT_CONVERSIONS[unitsName]
      const affineUnits = new _libcellml.Units()
      affineUnits.setName(unitsName)
      affineUnits.addUnitByReference(baseUnit)
      model.addUnits(affineUnits)
      affineUnits.delete()
      return
    }

    // Search available libraries.
    let found = false

    for (const entry of libraryStore.availableUnits) {
      // Parse library only if not already cached
      if (!unitsLibraryCache.has(entry.componentFile)) {
        const libModel = parser.parseModel(stripIdAttributes(entry.model))
        if (parser.errorCount() === 0) {
          unitsLibraryCache.set(entry.componentFile, libModel)
        } else {
          libModel.delete()
          handleLoggerErrors(parser, `Parser found ${parser.errorCount()} errors:`)
          continue
        }
      }

      const libModel = unitsLibraryCache.get(entry.componentFile)

      // Check if this library has the unit we need
      if (libModel.hasUnitsByName(unitsName)) {
        // Ensure we have an ImportSource for this file
        if (!unitsImportSourceMap.has(entry.componentFile)) {
          const importSource = new _libcellml.ImportSource()
          importSource.setUrl(entry.componentFile)
          importSource.setModel(libModel)

          // Register model with importer so it doesn't try to load from disk
          importer.addModel(libModel, entry.componentFile)

          unitsImportSourceMap.set(entry.componentFile, importSource)
        }

        // Create the Units object in our main model
        const importSource = unitsImportSourceMap.get(entry.componentFile)
        const importedUnits = new _libcellml.Units()
        importedUnits.setName(unitsName)
        importedUnits.setImportReference(unitsName)
        importedUnits.setImportSource(importSource)

        model.addUnits(importedUnits)
        importedUnits.delete()

        found = true
        break
      }
    }

    if (!found) {
      if (!unresolvedUnits.has(unitsName)) unresolvedUnits.set(unitsName, new Set())
      unresolvedUnits.get(unitsName).add(usedBy)
    }
  }

  try {
    // Added before the instances, so it can't take a name one of them has.
    const instanceNames = new Set(nodes.map((node) => node.data?.name))
    globalParameterComponent = addGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.globalParameters, instanceNames)
    parameterComponent = addGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.instanceParameters, instanceNames)

    // A boundary condition's value is used only when nothing in its coupled group supplies one.
    const boundaryValues = resolveBoundaryValues(nodes, edges, libraryStore.getMathAnalysis, storeOptions(libraryStore))
    // As in circulatory_autogen, nothing gives such a group a value. A scope that cuts it off from what computes it
    // falls back to their own values (see checkScope).
    if (boundaryValues.bcOnly.length && !allowBcOnly) {
      const groups = boundaryValues.bcOnly.map(({ label }) => label).join('; ')
      throw new Error(`Boundary conditions connected only to each other, so nothing computes them: ${groups}.`)
    }
    if (boundaryValues.conflicts.length) {
      throw new Error(`Conflicting boundary values: ${boundaryValues.conflicts.join('; ')}.`)
    }
    // libCellML would reject a variable set more than once, or accept it as a DAE and drop an equation.
    if (boundaryValues.overdetermined.length) {
      throw new Error(boundaryValues.overdetermined.map(({ message }) => message).join(' '))
    }
    // A value something else supplies is dropped (see resolveBoundaryValues).
    const isIgnored = (nodeId, v) => !!boundaryValues.ignored.get(nodeId)?.has(v.name)
    // A supplied boundary condition is set like a constant.
    const isSetAsConstant = (nodeId, v) =>
      (v.type === 'constant' && !isIgnored(nodeId, v)) ||
      (v.type === 'boundary_condition' && !!boundaryValues.supplied.get(nodeId)?.has(v.name))

    // Each instance constant's name in the one parameter list: its own, or its instance's where names would clash.
    const constants = nodes.flatMap((node) =>
      (node.data.variables ?? [])
        .filter((v) => isSetAsConstant(node.id, v) && !isEmpty(v.value))
        .map((v) => ({ key: mappingKeyOf(node.id, v.name), instance: node.data.name, name: v.name }))
    )
    const parameterNames = new Map(instanceParameterNames(constants).map((name, i) => [constants[i].key, name]))

    // Values live only in the parameter rows, so one left blank leaves its variable uninitialised.
    const missingValues = []

    // Each component's VoI, connected to the environment's once the model has an ODE.
    const voiVariables = []

    // ---------------------------------
    // Process Nodes (Create Components)
    // ---------------------------------
    for (const node of nodes) {
      const mathRef = node.data?.mathRef
      if (!mathRef) throw new Error(`Node '${node.data?.name ?? node.id}' has no mathRef.`)

      const modelString = libraryStore.availableMath.get(mathRef)
      if (!modelString) throw new Error(`Missing math definition for '${mathRef}'`)

      // A state a connection drives loses its own equation and initial value, in this instance only.
      const drivenStates = boundaryValues.driven.get(node.id)
      const instanceString = drivenStates ? dropDrivenStates(modelString, drivenStates.keys()) : modelString
      instanceSources?.set(node.id, { mathRef, name: node.data.name, xml: instanceString })
      // Ids, such as bg2cellml writes, would repeat in each instance of the same math. Annotated variables get
      // one, so the exported annotations can point at them.
      const annotated = libraryStore.getParsedModuleAnnotations?.(mathRef)?.variables?.map(({ variable }) => variable)
      const ids = prefixIdAttributes(instanceString, node.data.name, annotated)
      const modelFromInstance = parser.parseModel(ids.xml)

      const originalComponent = modelFromInstance.componentByIndex(0)
      originalComponent.setName(node.data.name)
      // An annotation's '<./model.cellml#name>' names the instance's component.
      originalComponent.setId(node.data.name)
      exportedIds?.set(node.id, { componentId: node.data.name, variableIds: ids.variableIds })

      model.addComponent(originalComponent)

      modelFromInstance.delete()

      nodeComponentMap.set(node.id, originalComponent)

      // The VoI is what the math integrates over, not a name; a value set in the parameter rows makes it a parameter.
      const analysis = libraryStore.getMathAnalysis?.(mathRef) ?? analyzeMathXml(modelString)
      const voiNames = findVoiNames(analysis)
      for (const v of node.data.variables ?? []) {
        if (v.type === 'global_constant' || isSetAsConstant(node.id, v)) voiNames.delete(v.name)
      }
      voiVariables.push({ component: originalComponent, voiNames, hasOde: analysis?.voi?.length > 0 })

      // Add Units found in MathML.
      const mathUnits = extractUnitsFromMath(originalComponent.math())
      for (const unitsName of mathUnits) {
        ensureUnitImported(unitsName, `${node.data.name}'s math`)
      }

      // Add Units found in Variables.
      for (let i = 0; i < originalComponent.variableCount(); i++) {
        const variable = originalComponent.variableByIndex(i)

        const units = variable.units()
        const unitsName = units.name()

        const nodeVariable = node.data.variables.find((v) => v.name === variable.name())
        if (nodeVariable && isIgnored(node.id, nodeVariable)) {
          const value =
            nodeVariable.type === 'global_constant' ? libraryStore.getGlobalConstant(variable.name())?.value : nodeVariable.value
          // A connected boundary condition's value is a fallback, and an empty Sum warns below.
          const isEmptySum = !!boundaryValues.emptySums.get(node.id)?.has(nodeVariable.name)
          // A driven state's unused initial value says so in the Parameters tab.
          const isDrivenInitial = [...(drivenStates?.values() ?? [])].some(({ initialiser }) => initialiser === nodeVariable.name)
          if (nodeVariable.type !== 'boundary_condition' && !isEmptySum && !isDrivenInitial) {
            console.warn(`"${node.data.name}" variable "${variable.name()}" is set by a connection; ignoring its parameter value ${value}.`)
          }
        } else if (nodeVariable) {
          if (nodeVariable.type === 'global_constant') {
            const v = libraryStore.getGlobalConstant(variable.name())
            if (!isEmpty(v?.value)) {
              if (v.units !== unitsName) ensureUnitImported(v.units, `global constant ${variable.name()}`)
              addVariableToParameterComponent(model, variable, globalParameterComponent, {
                ...v,
                name: variable.name(),
              })
            } else {
              missingValues.push(`${node.data.name}.${variable.name()}`)
            }
          } else if (boundaryValues.missing.get(node.id)?.has(nodeVariable.name)) {
            missingValues.push(`${node.data.name}.${variable.name()}`)
          } else if (isSetAsConstant(node.id, nodeVariable)) {
            const v = node.data.variables.find((cv) => cv.name === nodeVariable.name)
            if (!isEmpty(v?.value)) {
              if (v.units !== unitsName) ensureUnitImported(v.units, `${node.data.name}.${v.name}'s parameter row`)
              addVariableToParameterComponent(model, variable, parameterComponent, {
                ...v,
                name: parameterNames.get(mappingKeyOf(node.id, v.name)),
              })
            } else {
              missingValues.push(`${node.data.name}.${variable.name()}`)
            }
          }
        }

        ensureUnitImported(unitsName, `${node.data.name}.${variable.name()}`)

        variable.delete()
        units.delete()
      }
    }

    if (missingValues.length) {
      throw new Error(`Missing parameter values: ${listWithMore(missingValues, 10)}.`)
    }

    for (const module of inspectionModules) {
      ensureUnitImported(module.units, `inspection module ${module.name}`)
    }

    if (unresolvedUnits.size) {
      const listed = [...unresolvedUnits].map(([name, users]) => `${name} (used by ${listWithMore([...users], 3)})`)
      throw new Error(`Units no units file defines: ${listWithMore(listed, 3, '; ')}.`)
    }

    // ----------------------------------
    // Process Edges (Create Connections)
    // ----------------------------------

    const componentTrashCan = new Set()
    // The terms of each Sum variable, keyed `component::variable`: every connected Sum port on the
    // node contributes its terms here, so this is one equation per Sum variable, however many ports.
    const multiPortSums = new Map()
    const addSumTerm = (component, varName, term) => {
      const key = `${component.name()}::${varName}`
      if (!multiPortSums.has(key)) multiPortSums.set(key, { component, varName, terms: [] })
      if (term) multiPortSums.get(key).terms.push(term)
    }
    const unitsCache = new Map() // for resolveUnits, across the edges' couplings
    for (const edge of edges) {
      // Edges only carry source/target node ids plus resolved coupling data
      // (see WorkspaceView.vue's onConnect) — there is no edge.sourceNode /
      // edge.targetNode. Resolve components directly from the map built above.
      const sourceComp = nodeComponentMap.get(edge.source)
      const targetComp = nodeComponentMap.get(edge.target)

      if (!sourceComp || !targetComp) continue

      // Read the pre-resolved, slot-correct couplings stored on the edge.
      // These were computed by resolvePortCouplings at edge-creation time
      // (and recomputed on any edit), so ordinal slot assignment is already
      // correct — no need to re-derive from ports here.
      const couplings = edge.data?.couplings ?? []
      const sourceRows = nodes.find((node) => node.id === edge.source)?.data.variables
      const targetRows = nodes.find((node) => node.id === edge.target)?.data.variables

      for (const { sourcePort, targetPort } of couplings) {
        const [conflict] = couplingConflicts(sourcePort, targetPort).concat(
          couplingUnitConflicts(sourcePort, targetPort, sourceRows, targetRows, libraryStore.unitDefinitions, unitsCache)
        )
        if (conflict) throw new Error(`Cannot connect "${sourceComp.name()}" to "${targetComp.name()}": ${conflict}`)
        const sourceTypes = variableTypes(sourcePort)
        const targetTypes = variableTypes(targetPort)

        // Variables pair by position.
        for (let i = 0; i < Math.min(sourceTypes.length, targetTypes.length); i++) {
          const ends = [
            { component: sourceComp, port: sourcePort, varName: sourcePort.variables[i], type: sourceTypes[i] },
            { component: targetComp, port: targetPort, varName: targetPort.variables[i], type: targetTypes[i] },
          ]
          if (!ends[0].varName || !ends[1].varName) continue
          // A port naming a variable its math lacks (a stale or mismatched side-car port, say) cannot connect.
          for (const end of ends) requireVariable(end.component, end.varName, end.port).delete()
          const summed = ends.find((end) => end.type === 'Sum')
          const scaled = ends.find((end) => end.type === 'Multiply')
          if (!summed && !scaled) {
            connectVariables(model, sourceComp, ends[0].varName, targetComp, ends[1].varName)
            continue
          }

          // A Multiply variable reaches its neighbour times its factor, whichever end of the edge it is on.
          let term = ends.find((end) => end !== summed)
          if (scaled) {
            const factor = multiplyFactor(scaled.port, i)
            const { outputVarName } = createMultiplyComponent(model, scaled.component, scaled.varName, factor)
            mulComp ??= findGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.multiplications)
            term = { component: mulComp, varName: outputVarName }
          }
          if (summed) {
            addSumTerm(summed.component, summed.varName, term)
          } else {
            const neighbour = ends.find((end) => end !== scaled)
            const outputVar = requireVariable(mulComp, term.varName)
            try {
              const neighbourVar = requireVariable(neighbour.component, neighbour.varName, neighbour.port)
              _libcellml.Variable.addEquivalence(outputVar, neighbourVar)
              neighbourVar.delete()
            } finally {
              outputVar.delete()
            }
          }
        }
      }
    }

    // A Sum variable with nothing connected sums over nothing: it is 0, whatever its value (as in circulatory_autogen).
    for (const [nodeId, varNames] of boundaryValues.emptySums) {
      const component = nodeComponentMap.get(nodeId)
      const rows = nodes.find((node) => node.id === nodeId)?.data.variables ?? []
      for (const varName of varNames) {
        const value = rows.find((row) => row.name === varName)?.value
        const ignoring = isEmpty(value) ? '' : ` ignoring its value ${value} and`
        console.warn(`"${component.name()}" variable "${varName}" sums over its connections, but none are connected;${ignoring} setting it to 0.`)
        addSumTerm(component, varName)
      }
    }

    // Pass 2: one summation per Sum variable, over its terms (Multiply outputs included).
    for (const { component, varName, terms } of multiPortSums.values()) {
      createSummationComponent(model, component, varName, terms)
    }

    for (const comp of componentTrashCan) {
      comp && comp.delete()
    }

    // ------------------------------------------
    // Process Inspection Modules (Create Components)
    // ------------------------------------------
    for (const module of inspectionModules) {
      createInspectionModuleComponent(model, module, nodeComponentMap)
    }

    model.linkUnits()

    addEnvironmentComponent(model, voiVariables)

    if (globalParameterComponent.variableCount() === 0) {
      model.removeComponentByName(globalParameterComponent.name(), true)
    }

    if (parameterComponent.variableCount() === 0) {
      model.removeComponentByName(parameterComponent.name(), true)
    }

    // ------------------
    // PREPARE FOR EXPORT
    // ------------------

    // Resolve and Flatten
    importer.resolveImports(model, '.')
    const flattenedModel = importer.flattenModel(model)

    if (!flattenedModel) {
      handleLoggerErrors(importer, `Importer error count: ${importer.errorCount()}`)
    }

    if (importer.errorCount()) {
      flattenedModel.delete()
      handleLoggerErrors(importer, `Importer error count: ${importer.errorCount()}`)
    }

    // Before anything in libcellml.js reads the math, which wide math crashes.
    splitWideComponentMath(flattenedModel)

    if (check) {
      validator.validateModel(flattenedModel)
      if (validator.errorCount()) {
        handleLoggerErrors(validator, `Validator error count: ${validator.errorCount()}`)
      }

      analyser.analyseModel(flattenedModel)
      if (analyser.errorCount()) {
        flattenedModel.delete()
        handleLoggerErrors(analyser, `Analyser error count: ${analyser.errorCount()}`)
      }
    }

    let flattenedModelString = printer.printModel(flattenedModel, false)
    flattenedModel.delete()

    // Strip celsius unit references before re-parsing in prioritizeEnvironmentComponent,
    // so libCellML sees a clean model. See stripCelsiusToArbitraryUnit for known limitations.
    flattenedModelString = stripCelsiusToArbitraryUnit(flattenedModelString)

    flattenedModelString = prioritizeEnvironmentComponent(flattenedModelString)

    return new Blob([flattenedModelString], {
      type: 'application/x.vnd.cellml+xml',
    })
  } finally {
    // -------
    // CLEANUP
    // -------

    // Delete Component/Module Caches.
    mulComp?.delete()
    for (const cachedModel of modelCache.values()) cachedModel.delete()
    for (const component of nodeComponentMap.values()) component.delete()

    // Delete Unit Caches.
    for (const libModel of unitsLibraryCache.values()) libModel.delete()
    for (const importSource of unitsImportSourceMap.values()) importSource.delete()

    // Delete Main Objects.
    parameterComponent?.delete()
    globalParameterComponent?.delete()
    analyser.delete()
    model.delete()
    printer.delete()
    validator.delete()
    parser.delete()
    importer.delete()
  }
}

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
    { xmlMode: true }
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
      access: 'access',
      data_reference: 'unknown',
    })
  }
  return variables
}

function removeComments(node) {
  const children = Array.from(node.childNodes)

  for (const child of children) {
    if (child.nodeType === 8) {
      // 8 = Node.COMMENT_NODE
      node.removeChild(child)
    } else if (child.nodeType === 1) {
      // 1 = Element
      removeComments(child)
    }
  }
}

export function extractComponentsFromCellmlString(cellmlString) {
  if (!cellmlString) {
    return { xml: null, errors: ['CellML string not provided'] }
  }
  const parser = new _libcellml.Parser(false)
  const model = parser.parseModel(cellmlString)

  if (!model || parser.errorCount() > 0) {
    const errors = []
    for (let i = 0; i < parser.errorCount(); i++) {
      const error = parser.error(i)
      errors.push(error.description())
      error.delete()
    }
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

      extractedComponents.push({
        name: component.name(),
        math: printer.printModel(newModel, false),
        variables: extractVariablesFromMath(printer.printModel(newModel, false)),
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

export function doesComponentExistInModel(cellmlString, componentName) {
  if (cellmlString) {
    const parser = new _libcellml.Parser(false)
    const model = parser.parseModel(cellmlString)
    const component = model.componentByName(componentName, true)
    const hasComponent = component !== null
    if (component) component.delete()
    model.delete()
    parser.delete()
    return hasComponent
  }
  return false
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
      let next = `${component.getAttribute('name')}-${id}`
      for (let n = 2; used.has(next) || own.has(next); n++) next = `${component.getAttribute('name')}-${id}_${n}`
      idMap.set(id, next)
      el.setAttribute('id', next)
    }
    elements.forEach((el) => used.add(el.getAttribute('id')))
    models.push(idMap.size ? new XMLSerializer().serializeToString(doc) : xml)
    idMaps.push(idMap)
  }
  return { models, idMaps }
}

/**
 * Puts the components of several one-component models (as the library stores math) into one model. Their ids must
 * not repeat across the models (see uniqueComponentIds).
 *
 * @param {string} modelName - The combined model's name.
 * @param {string[]} componentModels - CellML models, each holding one component.
 * @param {Array<string|undefined>} [names] - A new name for each model's component, where given.
 * @returns {string} The combined model's CellML, one element per line.
 */
export function combineComponentModels(modelName, componentModels, names = []) {
  const parser = new _libcellml.Parser(false)
  const printer = new _libcellml.Printer()
  const model = new _libcellml.Model()
  model.setName(modelName)
  try {
    componentModels.forEach((componentModel, index) => {
      const source = parser.parseModel(componentModel)
      const component = source.componentByIndex(0)
      const clone = component.clone()
      if (names[index]) clone.setName(names[index])
      model.addComponent(clone)
      clone.delete()
      component.delete()
      source.delete()
    })
    return printer.printModel(model, false)
  } finally {
    model.delete()
    printer.delete()
    parser.delete()
  }
}

/**
 * Checks whether two CellML models are the same, whatever their order or whitespace between tags.
 *
 * @param {string} modelAString
 * @param {string} modelBString
 * @returns {boolean} False when either is blank.
 */
export function areModelsEquivalent(modelAString, modelBString) {
  if (!modelAString || !modelBString) {
    return false
  }

  if (modelAString.trim() === '' || modelBString.trim() === '') {
    return false
  }
  // libcellml compares math as text, which the browser's build parses with or without its indentation from one parse
  // to the next, so indentation is dropped first.
  const collapse = (xml) => xml.replace(/>\s+</g, '><')
  modelAString = collapse(modelAString)
  modelBString = collapse(modelBString)

  const garbageCollector = new Set() // To track created objects for cleanup
  try {
    const parser = new _libcellml.Parser(true)
    garbageCollector.add(parser)
    const modelA = parser.parseModel(modelAString)
    garbageCollector.add(modelA)
    const modelB = parser.parseModel(modelBString)
    garbageCollector.add(modelB)
    const equal = modelA.equals(modelB)

    return equal
  } finally {
    for (const obj of garbageCollector) {
      obj && obj.delete()
    }
  }
}

export function getModelComponentNames(modelString) {
  const componentNames = []
  if (modelString) {
    const parser = new _libcellml.Parser(false)
    const model = parser.parseModel(modelString)
    for (let i = 0; i < model.componentCount(); i++) {
      const component = model.componentByIndex(i)
      componentNames.push(component.name())
      component.delete()
    }
    model.delete()
    parser.delete()
  }
  return componentNames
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
  return new XMLSerializer().serializeToString(doc)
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
      model: { ...layout.model, blocks: layout.model.blocks.map((block) => (block.kind === 'comp' ? rename(block) : block)) },
    }),
  }
}

export function extractVoiAndParametersFromModel(modelString, parameterInfo) {
  const mappedParameters = {}
  const garbageCollector = new Set()
  try {
    const parser = new _libcellml.Parser(false)
    garbageCollector.add(parser)

    const model = parser.parseModel(modelString)
    garbageCollector.add(model)

    const analyser = new _libcellml.Analyser()
    garbageCollector.add(analyser)

    analyser.analyseModel(model)
    if (analyser.errorCount()) {
      handleLoggerErrors(analyser, `Analyser error count: ${analyser.errorCount()}`)
    }
    const analyserModel = analyser.analyserModel()
    garbageCollector.add(analyserModel)

    const voi = analyserModel.voi()
    garbageCollector.add(voi)

    for (const param of parameterInfo?.selections || []) {
      const paramComp = model.componentByName(param.nodeName, true)
      garbageCollector.add(paramComp)
      if (paramComp) {
        const paramVar = paramComp.variableByName(param.parameterName)
        garbageCollector.add(paramVar)
        if (paramVar) {
          for (let i = 0; i < paramVar.equivalentVariableCount(); i++) {
            const eqVar = paramVar.equivalentVariable(i)
            garbageCollector.add(eqVar)
            const mappedParent = eqVar.parent()
            garbageCollector.add(mappedParent)
            const mappedParentName = mappedParent?.name()
            if (param.type === 'global_constant' && isGeneratedComponent(mappedParent, PHLYNX_GENERATED_COMPONENTS.globalParameters)) {
              mappedParameters[`${param.nodeName}/${param.parameterName}`] = {
                name: eqVar.name(),
                componentName: mappedParentName,
              }
              break
            } else if (param.type === 'constant' && isGeneratedComponent(mappedParent, PHLYNX_GENERATED_COMPONENTS.instanceParameters)) {
              mappedParameters[`${param.nodeName}/${param.parameterName}`] = {
                name: eqVar.name(),
                componentName: mappedParentName,
              }
              break
            }
          }
        }
      }
    }

    // A valid model with no ODEs has no VOI.
    if (!voi) return { voi: null, mappedParameters }

    const voiVariable = voi.variable()
    garbageCollector.add(voiVariable)

    const component = voiVariable.parent()
    garbageCollector.add(component)

    const units = voiVariable.units()
    garbageCollector.add(units)

    const voiVariableData = { name: voiVariable.name(), componentName: component?.name(), units: units?.name() }

    return { voi: voiVariableData, mappedParameters }
  } finally {
    garbageCollector.forEach((obj) => obj?.delete())
  }
}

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
        `Parameter variable '${variable.name()}' has no equivalent variables. It is not connected to any component and will be ignored.`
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
      parentComp.delete()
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

    const parameterComponent = findParameterComponent(model, PHLYNX_GENERATED_COMPONENTS.instanceParameters, INSTANCE_PARAMETER_COMPONENT_NAMES)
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

    const globalParameterComponent = findParameterComponent(model, PHLYNX_GENERATED_COMPONENTS.globalParameters, GLOBAL_PARAMETER_COMPONENT_NAMES)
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
