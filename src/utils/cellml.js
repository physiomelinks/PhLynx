import { findVoiNames, isEmpty } from './variables.js'
import { analyzeMathXml } from '../services/math/analyzeMath.js'
import { isSetAsConstant as isConstantValue, resolveBoundaryValues, unsetMessage, storeOptions } from '../services/export/boundaryValues.js'
import { dropDrivenStates } from '../services/math/dropDrivenStates.js'
import { couplingConflicts, multiplyFactor, variableTypes } from './multiport.js'
import { couplingUnitConflicts } from './couplingUnits.js'
import { singleConnectionConflicts } from './edges.js'
import { loggerMessages } from './libcellmlLogger.js'
import { serializeXml, tryParseXml } from './xmlDom.js'
import {
  getCellmlAttributeNode,
  prefixIdAttributes,
  splitWideMath,
  stripCelsiusToArbitraryUnit,
  stripIdAttributes,
} from './cellmlDom.js'
import {
  AFFINE_UNIT_CONVERSIONS,
  CELLML_NS,
  MATHML_NS,
  PHLYNX_ENVIRONMENT_COMPONENT_ID,
  PHLYNX_GENERATED_COMPONENTS,
} from './constants.js'
import { listWithMore } from './text'
import { _libcellml } from './cellml/libcellml.js'
import {
  addEnvironmentComponent,
  addGeneratedComponent,
  addVariableToParameterComponent,
  connectVariables,
  createInspectionModuleComponent,
  createMultiplyComponent,
  createSummationComponent,
  findGeneratedComponent,
  isAffineUnit,
  isGeneratedComponent,
  isStandardUnit,
  requireVariable,
} from './cellml/generatedComponents.js'
import { extractComponentsFromCellmlString } from './cellml/components.js'


export { loggerMessages }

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
    const issues = loggerMessages(parser).map((description) => ({ description }))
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

function extractUnitsFromMath(multiBlockMathString) {
  const wrappedString = `<root>${multiBlockMathString}</root>`

  // Parse the XML String
  const { doc, error } = tryParseXml(wrappedString)

  // Check for parsing errors (optional safety)
  if (!doc) {
    console.error('XML Parse Error:', error)
    throw new Error(`XML Parse Error: ${error?.message ?? error}`)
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
  const messages = loggerMessages(logger).map((description, i) => `[${i + 1}]: ${description}`)
  console.log(headerMessage)
  messages.forEach((message) => console.log(message))
  if (!dontThrow) {
    throw new Error([headerMessage, ...messages].join('\n'))
  }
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
  const updatedXmlString = serializeXml(doc)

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
 * Imports a units definition from the library's units files, unless the model has it or it is standard.
 *
 * @param {object} ctx - generateFlattenedModel's model, parser, importer and library store, and its units caches.
 * @param {string} unitsName
 * @param {string} usedBy - What uses them, such as `component.variable`, named if no units file defines them.
 */
function ensureUnitImported(ctx, unitsName, usedBy) {
  const { model, parser, importer, libraryStore, unitsLibraryCache, unitsImportSourceMap, unresolvedUnits } = ctx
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

/**
 * Adds a component for each node, from its math, and a parameter for each value its rows set, importing the units
 * they use. Throws if a row it needs has no value.
 *
 * @param {object} ctx - generateFlattenedModel's shared state.
 * @param {Array} nodes - The workspace nodes.
 * @param {object} boundaryValues - From resolveBoundaryValues.
 * @param {object} globalParameterComponent - The component that holds global constants.
 * @param {object} parameterComponent - The component that holds instance parameters.
 * @returns {Array} Each component's VoI, for addEnvironmentComponent.
 */
function addInstances(ctx, nodes, boundaryValues, globalParameterComponent, parameterComponent) {
  const { model, parser, libraryStore, nodeComponentMap, exportedIds, instanceSources } = ctx
  // A value something else supplies is dropped (see resolveBoundaryValues).
  const isIgnored = (nodeId, v) => !!boundaryValues.ignored.get(nodeId)?.has(v.name)
  const isSetAsConstant = (nodeId, v) => isConstantValue(boundaryValues, nodeId, v)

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
      ensureUnitImported(ctx, unitsName, `${node.data.name}'s math`)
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
            if (v.units !== unitsName) ensureUnitImported(ctx, v.units, `global constant ${variable.name()}`)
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
          if (!isEmpty(nodeVariable.value)) {
            if (nodeVariable.units !== unitsName) {
              ensureUnitImported(ctx, nodeVariable.units, `${node.data.name}.${nodeVariable.name}'s parameter row`)
            }
            addVariableToParameterComponent(model, variable, parameterComponent, {
              ...nodeVariable,
              name: parameterNames.get(mappingKeyOf(node.id, nodeVariable.name)),
            })
          } else {
            missingValues.push(`${node.data.name}.${variable.name()}`)
          }
        }
      }

      ensureUnitImported(ctx, unitsName, `${node.data.name}.${variable.name()}`)

      variable.delete()
      units.delete()
    }
  }

  if (missingValues.length) {
    throw new Error(`Missing parameter values: ${listWithMore(missingValues, 10)}.`)
  }

  return voiVariables
}

/**
 * Connects the variables each edge couples, through a multiplication where a Multiply variable is coupled and a
 * summation for each Sum variable. Throws if a coupling conflicts.
 *
 * @param {object} ctx - generateFlattenedModel's shared state.
 * @param {Array} nodes - The workspace nodes.
 * @param {Array} edges - The workspace edges.
 * @param {object} boundaryValues - From resolveBoundaryValues.
 */
function addCouplings(ctx, nodes, edges, boundaryValues) {
  const { model, libraryStore, nodeComponentMap } = ctx
  // ----------------------------------
  // Process Edges (Create Connections)
  // ----------------------------------

  // The terms of each Sum variable, keyed `component::variable`: every connected Sum port on the
  // node contributes its terms here, so this is one equation per Sum variable, however many ports.
  const multiPortSums = new Map()
  const addSumTerm = (component, varName, term) => {
    const key = `${component.name()}::${varName}`
    if (!multiPortSums.has(key)) multiPortSums.set(key, { component, varName, terms: [] })
    if (term) multiPortSums.get(key).terms.push(term)
  }
  const unitsCache = new Map() // for resolveUnits, across the edges' couplings
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  for (const edge of edges) {
    // Edges only carry source/target node ids plus resolved coupling data
    // (see WorkspaceView.vue's onConnect) — there is no edge.sourceNode /
    // edge.targetNode. Resolve components directly from the map addInstances builds.
    const sourceComp = nodeComponentMap.get(edge.source)
    const targetComp = nodeComponentMap.get(edge.target)

    if (!sourceComp || !targetComp) continue

    // Read the pre-resolved, slot-correct couplings stored on the edge.
    // These were computed by resolvePortCouplings at edge-creation time
    // (and recomputed on any edit), so ordinal slot assignment is already
    // correct — no need to re-derive from ports here.
    const couplings = edge.data?.couplings ?? []
    const sourceRows = nodeById.get(edge.source)?.data.variables
    const targetRows = nodeById.get(edge.target)?.data.variables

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
          ctx.mulComp ??= findGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.multiplications)
          term = { component: ctx.mulComp, varName: outputVarName }
        }
        if (summed) {
          addSumTerm(summed.component, summed.varName, term)
        } else {
          const neighbour = ends.find((end) => end !== scaled)
          const outputVar = requireVariable(ctx.mulComp, term.varName)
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
    const rows = nodeById.get(nodeId)?.data.variables ?? []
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
  const nodeComponentMap = new Map() // Key: NodeID,         Value: libcellml.Component
  const unitsLibraryCache = new Map() // Key: componentFile,  Value: libcellml.Model
  const unitsImportSourceMap = new Map() // Key: componentFile,  Value: libcellml.ImportSource

  const unresolvedUnits = new Map() // Key: unitsName,      Value: Set of what uses them

  const ctx = {
    model,
    parser,
    importer,
    libraryStore,
    nodeComponentMap,
    unitsLibraryCache,
    unitsImportSourceMap,
    unresolvedUnits,
    exportedIds,
    instanceSources,
    mulComp: null, // generated_multiplications, kept until Pass 2 sums the outputs it holds
  }

  try {
    // Added before the instances, so it can't take a name one of them has.
    const instanceNames = new Set(nodes.map((node) => node.data?.name))
    globalParameterComponent = addGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.globalParameters, instanceNames)
    parameterComponent = addGeneratedComponent(model, PHLYNX_GENERATED_COMPONENTS.instanceParameters, instanceNames)

    // As in CA, a single-connection port takes one connection in each role.
    const reused = singleConnectionConflicts(nodes, edges)
    if (reused.length) throw new Error(reused.join(' '))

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
    // As in circulatory_autogen, a configured variable nothing computes or connects stops the model.
    if (boundaryValues.unset.length) throw new Error(unsetMessage(boundaryValues.unset))
    // libCellML would reject a variable set more than once, or accept it as a DAE and drop an equation.
    if (boundaryValues.overdetermined.length) {
      throw new Error(boundaryValues.overdetermined.map(({ message }) => message).join(' '))
    }

    const voiVariables = addInstances(ctx, nodes, boundaryValues, globalParameterComponent, parameterComponent)

    for (const module of inspectionModules) {
      ensureUnitImported(ctx, module.units, `inspection module ${module.name}`)
    }

    if (unresolvedUnits.size) {
      const listed = [...unresolvedUnits].map(([name, users]) => `${name} (used by ${listWithMore([...users], 3)})`)
      throw new Error(`Units no units file defines: ${listWithMore(listed, 3, { separator: '; ' })}.`)
    }

    addCouplings(ctx, nodes, edges, boundaryValues)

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
        flattenedModel.delete()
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
    ctx.mulComp?.delete()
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
            } else if (param.type !== 'global_constant' && isGeneratedComponent(mappedParent, PHLYNX_GENERATED_COMPONENTS.instanceParameters)) {
              // A boundary condition that uses its own value is an instance parameter too.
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
