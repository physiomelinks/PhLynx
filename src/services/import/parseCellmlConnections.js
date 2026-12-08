/**
 * parseCellMLConnections.js
 *
 * Parses a CellML 1.x/2.x file and extracts:
 *   - The connections between components as edges
 *   - The components as Vue Flow nodes (instances)
 *   - The components as normalized library modules ready for the store
 */

import {
  MAIN_NODE_TYPE,
  PARAMETER_COMPONENT_NAMES,
  PHLYNX_ENVIRONMENT_COMPONENT_ID,
  PHLYNX_GENERATED_COMPONENTS,
  PHLYNX_GENERATED_COMPONENT_IDS,
  TIME_NAMES,
  TIME_UNITS,
} from '../../utils/constants'
import { isNumericLiteral } from '../../utils/variables'
import { tryParseXml } from '../../utils/xmlDom'
import { mathRefOf } from '../../utils/namespaces'
import { unionFind } from '../../utils/unionFind'
import { edgeIdBetween } from '../../utils/edges'
import { cyrb53 } from '../../utils/misc'

/**
 * Lists the variables a component's math computes: each equation's left-hand side, or the variable
 * it differentiates.
 *
 * @param {Element} compElement
 * @returns {Set<string>}
 */
function getComputedVariables(compElement) {
  const computed = new Set()

  for (const mathEl of compElement.querySelectorAll('math')) {
    for (const apply of mathEl.children) {
      if (apply.tagName !== 'apply') continue
      const children = Array.from(apply.children)
      if (children[0]?.tagName !== 'eq') continue

      const lhs = children[1]
      if (lhs?.tagName === 'ci') {
        computed.add(lhs.textContent.trim())
      } else if (lhs?.tagName === 'apply') {
        // The differentiated variable, not the <bvar>'s.
        const diffCi = Array.from(lhs.children).find((child) => child.tagName === 'ci')
        if (diffCi) computed.add(diffCi.textContent.trim())
      }
    }
  }

  return computed
}

/**
 * Lists the variables a component owns: those its math computes, and those with an initial value.
 *
 * @param {Element} compElement
 * @param {Set<string>} computed - From getComputedVariables.
 * @returns {Set<string>}
 */
function getOwnedVariables(compElement, computed) {
  const owned = new Set(computed)

  for (const variable of compElement.querySelectorAll('variable')) {
    if (variable.getAttribute('initial_value') !== null) {
      const varName = variable.getAttribute('name')
      if (varName) owned.add(varName)
    }
  }

  return owned
}

/**
 * Builds a module row; a shared constant's value types it `constant`, otherwise `variable` for
 * reconcileRows to type (readers become boundary conditions).
 *
 * @param {string} name
 * @param {string} units
 * @param {string|null} sharedValue - A shared constant's value, else null.
 * @returns {Object}
 */
function buildVariableRow(name, units, sharedValue) {
  return {
    name,
    value: sharedValue,
    units,
    access: 'access',
    type: sharedValue === null ? 'variable' : 'constant',
    data_reference: null,
  }
}

/**
 * Finds the shared constants: per connected set of variables, its only owner when that owner has a
 * numeric initial value nothing computes. A set with several owners has none, so the conflict still
 * reaches checkScope.
 *
 * @param {Array<{comp1: string, var1: string, comp2: string, var2: string}>} mappings
 * @param {Map<string, Set<string>>} ownedVars - By component.
 * @param {Map<string, Map<string, string>>} constantValues - Candidate values, by component.
 * @returns {Map<string, Map<string, string>>} Each constant's value, by component.
 */
function findSharedConstants(mappings, ownedVars, constantValues) {
  const sets = unionFind()
  const keyOf = (comp, name) => JSON.stringify([comp, name])
  for (const { comp1, var1, comp2, var2 } of mappings) sets.union(keyOf(comp1, var1), keyOf(comp2, var2))

  const owners = new Map()
  for (const key of [...sets.keys()]) {
    const [comp, name] = JSON.parse(key)
    if (!ownedVars.get(comp)?.has(name)) continue
    const set = sets.find(key)
    owners.set(set, [...(owners.get(set) ?? []), { comp, name }])
  }

  const shared = new Map()
  for (const [owner, ...others] of owners.values()) {
    const value = constantValues.get(owner.comp)?.get(owner.name)
    if (others.length > 0 || value === undefined) continue
    if (!shared.has(owner.comp)) shared.set(owner.comp, new Map())
    shared.get(owner.comp).set(owner.name, value)
  }
  return shared
}

/** The key of an unordered pair of components. */
const pairKeyOf = (comp1, comp2) => [comp1, comp2].sort().join('|||')

/**
 * Finds what an import leaves out: the environment component and the time variables it holds, and the parameter
 * components a PhLynx export adds.
 *
 * @param {Document} doc
 * @returns {{excludedComponents: Set<string>, excludedVarNames: Set<string>, parameterComponents: string[]}}
 */
function readEnvironment(doc) {
  // A PhLynx export marks the environment it adds by id, which leaves a module called environment a module.
  const components = Array.from(doc.querySelectorAll('component'))
  const phlynxEnvironment = components.find((comp) => comp.getAttribute('id') === PHLYNX_ENVIRONMENT_COMPONENT_ID)
  const environment =
    phlynxEnvironment ?? components.find((comp) => ['environment', 'Environment'].includes(comp.getAttribute('name')))
  const excludedComponents = new Set([phlynxEnvironment ? phlynxEnvironment.getAttribute('name') : 'environment'])
  // Likewise its parameter components. A model exported before PhLynx gave them ids is read by their names.
  const isPhlynxExport = components.some((comp) => PHLYNX_GENERATED_COMPONENT_IDS.has(comp.getAttribute('id')))
  const parameterIds = new Set([PHLYNX_GENERATED_COMPONENTS.globalParameters.id, PHLYNX_GENERATED_COMPONENTS.instanceParameters.id])
  const parameterComponents = components
    .filter((comp) =>
      isPhlynxExport ? parameterIds.has(comp.getAttribute('id')) : PARAMETER_COMPONENT_NAMES.has(comp.getAttribute('name'))
    )
    .map((comp) => comp.getAttribute('name'))
  const excludedVarNames = new Set()
  for (const variable of environment?.querySelectorAll('variable') ?? []) {
    const varName = variable.getAttribute('name')
    const varUnits = variable.getAttribute('units') ?? ''
    if (varName && (TIME_NAMES.has(varName) || TIME_UNITS.has(varUnits))) {
      excludedVarNames.add(varName)
    }
  }
  return { excludedComponents, excludedVarNames, parameterComponents }
}

/**
 * Reads each component's variables, the variables it owns and its constant candidates.
 *
 * @param {Document} doc
 * @returns {{variableInfo: Map<string, Map<string, {units: string}>>, ownedVars: Map<string, Set<string>>,
 *   constantValues: Map<string, Map<string, string>>}} Each by component.
 */
function readComponents(doc) {
  const variableInfo = new Map()
  const ownedVars = new Map()
  // Numeric initial values nothing computes, by component: constants if they turn out to be shared.
  const constantValues = new Map()

  for (const comp of doc.querySelectorAll('component')) {
    const compName = comp.getAttribute('name')
    if (!compName) continue

    const computed = getComputedVariables(comp)
    const varMap = new Map()
    const constants = new Map()
    for (const variable of comp.querySelectorAll('variable')) {
      const varName = variable.getAttribute('name')
      if (!varName) continue
      varMap.set(varName, {
        units: variable.getAttribute('units') ?? 'dimensionless',
      })
      const initialValue = variable.getAttribute('initial_value')?.trim()
      if (isNumericLiteral(initialValue) && !computed.has(varName)) constants.set(varName, initialValue)
    }
    variableInfo.set(compName, varMap)
    ownedVars.set(compName, getOwnedVariables(comp, computed))
    constantValues.set(compName, constants)
  }
  return { variableInfo, ownedVars, constantValues }
}

/**
 * Reads the `<connection>` blocks between components that aren't left out, with the variable mappings that aren't.
 *
 * @param {Document} doc
 * @param {Set<string>} excludedComponents
 * @param {Set<string>} excludedVarNames
 * @returns {{pairInfoMap: Map<string, {comp1: string, comp2: string, mappings: Array<{var1: string, var2: string}>}>,
 *   edgeSet: Map<string, {source: string, target: string}>, allMappings: Array<Object>}} The first connection of each
 *   pair, by pair key, and every mapping.
 */
function readConnections(doc, excludedComponents, excludedVarNames) {
  const pairInfoMap = new Map()
  const edgeSet = new Map()
  const allMappings = []

  for (const connection of doc.querySelectorAll('connection')) {
    let comp1, comp2
    const mapComponents = connection.querySelector('map_components')
    if (mapComponents) {
      comp1 = mapComponents.getAttribute('component_1')
      comp2 = mapComponents.getAttribute('component_2')
    } else {
      comp1 = connection.getAttribute('component_1')
      comp2 = connection.getAttribute('component_2')
    }

    if (!comp1 || !comp2) continue
    if (excludedComponents.has(comp1) || excludedComponents.has(comp2)) continue

    const pairKey = pairKeyOf(comp1, comp2)

    const validMappings = []
    for (const mapVar of connection.querySelectorAll('map_variables')) {
      const var1 = mapVar.getAttribute('variable_1')
      const var2 = mapVar.getAttribute('variable_2')
      if (!var1 || !var2) continue
      if (excludedVarNames.has(var1) || excludedVarNames.has(var2)) continue
      validMappings.push({ var1, var2 })
    }

    if (validMappings.length === 0) continue
    allMappings.push(...validMappings.map(({ var1, var2 }) => ({ comp1, var1, comp2, var2 })))

    if (!pairInfoMap.has(pairKey)) {
      pairInfoMap.set(pairKey, { comp1, comp2, mappings: validMappings })
      edgeSet.set(pairKey, { source: comp1, target: comp2 })
    }
  }
  return { pairInfoMap, edgeSet, allMappings }
}

/**
 * Chooses which side of a variable mapping names the port: the side that owns its variable, or, when both or
 * neither do, the variable whose name sorts first.
 *
 * @param {string} comp1
 * @param {string} var1
 * @param {string} comp2
 * @param {string} var2
 * @param {Map<string, Set<string>>} ownedVars - By component.
 * @returns {{label: string, owner: string}} The variable and component naming the port.
 */
function canonicalOwner(comp1, var1, comp2, var2, ownedVars) {
  const owned1 = ownedVars.get(comp1)?.has(var1)
  const owned2 = ownedVars.get(comp2)?.has(var2)
  if (owned1 && !owned2) return { label: var1, owner: comp1 }
  if (owned2 && !owned1) return { label: var2, owner: comp2 }
  const label = [var1, var2].sort()[0]
  return { label, owner: label === var1 ? comp1 : comp2 }
}

/**
 * Builds a component's ports: a general port for each variable mapping it takes part in, named for the side that
 * owns the variable, once each.
 *
 * @param {string} compName
 * @param {Map<string, {source: string, target: string}>} edgeSet
 * @param {Map<string, Object>} pairInfoMap
 * @param {Map<string, Set<string>>} ownedVars
 * @returns {Array<Object>}
 */
function buildPorts(compName, edgeSet, pairInfoMap, ownedVars) {
  return [...edgeSet.values()]
    .filter(({ source, target }) => source === compName || target === compName)
    .reduce((acc, { source, target }) => {
      const info = pairInfoMap.get(pairKeyOf(source, target))
      if (!info) return acc

      for (const { var1, var2 } of info.mappings) {
        const { label, owner } = canonicalOwner(info.comp1, var1, info.comp2, var2, ownedVars)
        const portLabel = `${label}__${owner}`
        const localVar = info.comp1 === compName ? var1 : var2

        // Checking against 'label' as defined in normalisePorts
        if (!acc.some((p) => p.label === portLabel)) {
          acc.push({
            portType: 'general_ports',
            label: portLabel,
            multiportType: 'True',
            variables: [localVar],
          })
        }
      }
      return acc
    }, [])
}

export function parseCellMLConnections(cellmlContent, componentFile) {
  const { doc, error } = tryParseXml(cellmlContent)
  if (error !== null) {
    throw new Error(`Failed to parse CellML XML: ${error}`)
  }

  // Named from the file's name and content, so importing the same file again gives the same subtype (and reuses its
  // modules), while another file, even of the same name, gets its own.
  const cellmlModuleSubtype = `cellml_import_${cyrb53(`${componentFile}\n${cellmlContent}`).toString(36)}`

  const { excludedComponents, excludedVarNames, parameterComponents } = readEnvironment(doc)
  const { variableInfo, ownedVars, constantValues } = readComponents(doc)
  const { pairInfoMap, edgeSet, allMappings } = readConnections(doc, excludedComponents, excludedVarNames)
  const sharedConstants = findSharedConstants(allMappings, ownedVars, constantValues)

  // The components an import keeps: those that aren't left out and connect to another.
  const validComponentNames = [...variableInfo.keys()].filter(
    (name) =>
      !excludedComponents.has(name) &&
      [...edgeSet.values()].some(({ source, target }) => source === name || target === name)
  )

  const nodes = []
  const modules = []
  for (const compName of validComponentNames) {
    const ports = buildPorts(compName, edgeSet, pairInfoMap, ownedVars)
    const constants = sharedConstants.get(compName)
    const variables = []
    for (const [varName, { units }] of variableInfo.get(compName)) {
      variables.push(buildVariableRow(varName, units, constants?.get(varName) ?? null))
    }

    const moduleRef = `${compName}:${cellmlModuleSubtype}`
    const mathRef = mathRefOf(componentFile, compName)

    nodes.push({
      id: compName,
      type: MAIN_NODE_TYPE,
      position: { x: 0, y: 0 },
      data: {
        name: compName,
        moduleRef,
        mathRef,
        variables,
        ports,
      },
    })

    modules.push({
      moduleRef,
      mathRef,
      name: compName,
      variables,
      ports,
      // No author chose these types, so instances type their rows from the math and ports (see configuredTypes).
      typesInferred: true,
    })
  }

  const edges = [...edgeSet.keys()].map((pairKey) => {
    const { source, target } = edgeSet.get(pairKey)
    const info = pairInfoMap.get(pairKey)

    return {
      id: edgeIdBetween(source, target),
      source,
      target,
      data: {
        rawMappings: info.mappings,
      },
    }
  })

  return { components: validComponentNames, parameterComponents, nodes, modules, edges, cellmlModuleSubtype }
}
