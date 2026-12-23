import { PORT_TYPE_OPTIONS } from './constants'
import { toRaw } from 'vue'
import { extractVariablesFromMath } from './cellml/components'
import { multiplyFactor, parseMultiportStrict, parseMultiport, unparseMultiport, variableTypes } from './multiport'
import { moduleRefOf, namespaceOfModuleRef, splitMathRef } from './namespaces'

/**
 * Splits a module ref into its type, subtype and, for a module in a namespace, the namespace.
 *
 * @param {string} moduleRef - `type:subtype` or `type:subtype:namespace`.
 * @returns {{ moduleType: string, moduleSubtype: string, namespace: string|null }}
 */
export function parseModuleRef(moduleRef) {
  const [moduleType, moduleSubtype] = moduleRef.split(':')
  return { moduleType, moduleSubtype, namespace: namespaceOfModuleRef(moduleRef) }
}

/**
 * Gives a module a ref no module on other math holds. MVP user modules all kept the template's
 * `new_module:phlynx`, a user copy of a library module kept the library's ref, and two files can
 * hold components of the same name.
 *
 * @param {string} moduleRef - The ref wanted.
 * @param {string} mathRef - The math the module uses.
 * @param {(ref: string) => Object|undefined} getModule - Finds a module taken so far by its ref.
 * @returns {string} The wanted ref when it is free or names the same math, else `<component>:default`,
 *   with the subtype numbered `_2`, `_3`, ... until free. The wanted ref's namespace is kept.
 */
export function uniqueModuleRef(moduleRef, mathRef, getModule) {
  const isFree = (ref) => !getModule(ref) || getModule(ref).mathRef === mathRef
  if (isFree(moduleRef)) return moduleRef

  const componentName = splitMathRef(mathRef)?.component
  const namespace = namespaceOfModuleRef(moduleRef)
  let ref = moduleRefOf(componentName, 'default', namespace)
  for (let i = 2; !isFree(ref); i++) ref = moduleRefOf(componentName, `default_${i}`, namespace)
  return ref
}

/** The keys of a config entry PhLynx reads and writes itself; the rest are kept as the module's `configExtras`. */
const HANDLED_CONFIG_KEYS = new Set([
  'module_type',
  'module_subtype',
  'component_file',
  'component_type',
  'default_parameterisation',
  'entrance_ports',
  'exit_ports',
  'general_ports',
  'variables_and_units',
])

/**
 * Makes a library module from a CA module config.
 *
 * @param {Object} config - One entry of a module config file. Its `component_file` must already be
 *   the library's key for the file (see resolveComponentFile).
 * @param {Object} [options]
 * @param {string|null} [options.namespace] - The namespace the config is loaded into; qualifies the module ref.
 * @returns {Object} The module, with `defaultParameterisation` when the config names one, and `configExtras`
 *   holding every other key (api, delay_info, phlynx_ metadata, a non-CellML module_format, ...) for the export
 *   to write back as it was.
 */
export function normaliseConfig(config, { namespace = null } = {}) {
  const module = {
    moduleRef: moduleRefOf(config.module_type, config.module_subtype, namespace),
    mathRef: `${config.component_file}:${config.component_type}`,
    ports: normalisePorts(config, { strict: true }),
    variables: normaliseVariables(config.variables_and_units),
  }
  if (config.default_parameterisation) module.defaultParameterisation = config.default_parameterisation
  const extras = Object.fromEntries(
    Object.entries(config).filter(([key, value]) => !HANDLED_CONFIG_KEYS.has(key) && !(key === 'module_format' && value === 'cellml'))
  )
  if (Object.keys(extras).length) module.configExtras = extras
  return module
}

export function buildModule(moduleRef, mathRef, math, defaults) {
  return {
    moduleRef: moduleRef,
    mathRef: mathRef,
    ports: [],
    variables: extractVariablesFromMath(math, true, defaults),
  }
}

/**
 * A config's ports as PhLynx stores them. A port whose multi_port is a list is marked multiportList, so the
 * editors keep it a list (see utils/multiport.js).
 *
 * @param {Object} config - A CA module config entry.
 * @param {Object} [options]
 * @param {boolean} [options.strict] - Refuse a multi_port CA refuses, with CA's message (see parseMultiportStrict);
 *   otherwise read it leniently, as old workspaces need.
 * @throws {Error} when strict, for a multi_port CA refuses.
 */
export function normalisePorts(config, { strict = false } = {}) {
  const ports = []
  const description = `module config entry (${config?.module_type ?? '?'}, ${config?.module_subtype ?? '?'})`

  PORT_TYPE_OPTIONS.forEach((portType) => {
    const list = config?.[portType.value] || []
    for (const p of list) {
      ports.push({
        portType: portType.value,
        label: p.port_type, 
        variables: p.variables || [],
        multiportType: strict ? parseMultiportStrict(p, description) : parseMultiport(p.multi_port),
        ...(Array.isArray(p.multi_port) && { multiportList: true }),
        ...(p.multiply_factor != null && { multiplyFactor: p.multiply_factor }),
        ...(isTrue(p.only_one_port) && { onlyOnePort: true }),
      })
    }
  })
  return ports
}

// applied on export
export function restorePorts(ports) {
  const config = {}
  
  PORT_TYPE_OPTIONS.forEach((portType) => {
    config[portType.value] = []
  })

  for (const p of (ports || [])) {
    if (!config[p.portType]) {
      config[p.portType] = []
    }

    const portEntry = {
      port_type: p.label,
      variables: toRaw(p.variables) || [],
    }

    const multiPortValue = unparseMultiport(p)
    if (multiPortValue !== undefined) portEntry.multi_port = multiPortValue
    const factor = exportedMultiplyFactor(p)
    if (factor !== undefined) portEntry.multiply_factor = factor
    if (p.onlyOnePort) portEntry.only_one_port = true

    config[p.portType].push(portEntry)
  }

  return config
}

export function normaliseVariables(RawVariablesAndUnits = []) {
  return RawVariablesAndUnits.map(([name, units, access, type]) => ({
    name,
    value: null,
    units,
    access,
    type,
    data_reference: null,
  }))
}

export function restoreVariables(variables = []) {
  return variables.map(v => [
    v.name,
    v.units,
    v.access,
    v.type
  ])
}

const isTrue = (value) => value === true || value === 'True'

/**
 * A port's `multiply_factor` as circulatory_autogen reads it: one number when the port has one factor for its
 * Multiply variables, else a list aligned with the variables, null for the others. Undefined for a port with no
 * Multiply variable, as CA refuses a factor there.
 */
function exportedMultiplyFactor(port) {
  let types
  try {
    types = variableTypes(port)
  } catch {
    return undefined
  }
  const factors = types.map((type, i) => (type === 'Multiply' ? multiplyFactor(port, i) : null))
  const used = factors.filter((_, i) => types[i] === 'Multiply')
  if (!used.length) return undefined
  return !Array.isArray(port.multiplyFactor) && new Set(used).size === 1 ? used[0] : factors
}

