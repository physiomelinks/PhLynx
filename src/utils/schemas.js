import {
  validateComponentEntry,
  validateModuleArray,
  validateParameters,
  validateSupermoduleEntry,
} from '../schemas/physiome_schemas/validators'

/** The physiome_schemas version vendored in src/schemas/physiome_schemas (CA, CUFLynx and physiome-modules pin one). */
export const PHYSIOME_SCHEMAS = { tag: 'v0.1.0', commit: 'f71da7f95c7c0cf78210af2c1917b55a2ab9b2f0' }

/** At most this many problems are listed in one error. */
const MAX_LISTED = 5

/** Older keys the schemas refuse, with what replaces each. */
const OLDER_KEYS = {
  vessel_type: 'module_type',
  BC_type: 'module_subtype',
  inp_vessels: 'inp_instances',
  out_vessels: 'out_instances',
  module_file: 'component_file',
  default_instance: 'default_parameterisation',
  instance: 'parameterisation',
  submodules: 'submodule_versions',
}

/** What each pattern in the schemas asks for, by the pattern. */
const PATTERN_RULES = {
  '^\\s*\\S+\\s*$': 'a name with no spaces inside it',
  '^\\s*(?!_)(?![^\\s/]*__)[^\\s/]*[^\\s/_]\\s*$': 'an instance name: no spaces, no "/", no "__", and no "_" at either end',
  '^[^/\\\\]*[^/\\\\\\s][^/\\\\]*$': 'a folder name, with no "/" or "\\"',
  '^\\s*[-+]?(\\d+\\.?\\d*|\\.\\d+)([eE][-+]?\\d+)?\\s*$': 'a number',
}

/**
 * `/entrance_ports/0/variables/2` as `entrance_ports[0].variables[2]`; with `asPath`, `/heart/lv/E_A` as `heart/lv/E_A`,
 * as parameters are named.
 */
function fieldOf(instancePath, asPath = false) {
  const parts = instancePath
    .split('/')
    .slice(1)
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
  if (asPath) return parts.join('/')
  return parts.reduce((text, part) => (/^\d+$/.test(part) ? `${text}[${part}]` : text ? `${text}.${part}` : part), '')
}

function valueAt(data, instancePath) {
  return instancePath
    .split('/')
    .slice(1)
    .reduce((value, part) => value?.[part.replace(/~1/g, '/').replace(/~0/g, '~')], data)
}

const show = (value) => (typeof value === 'string' ? `"${value}"` : JSON.stringify(value))

/**
 * One sentence per problem Ajv found in one entry or record. An anyOf or oneOf that failed is one problem (its
 * alternatives' errors are dropped), and so is a `not` that names older keys.
 */
function describe(errors, data, asPath = false) {
  const alternatives = errors.filter((e) => e.keyword === 'anyOf' || e.keyword === 'oneOf').map((e) => e.instancePath)
  const underAlternative = (e) =>
    alternatives.some((path) => e.keyword !== 'anyOf' && e.keyword !== 'oneOf' && (e.instancePath === path || e.instancePath.startsWith(`${path}/`)))
  const kept = errors.filter((e) => e.keyword !== 'if' && !underAlternative(e))
  // An anyOf inside another one's alternative names the same field again.
  const outermost = kept.filter(
    (e) => !(['anyOf', 'oneOf'].includes(e.keyword) && kept.some((o) => o !== e && ['anyOf', 'oneOf'].includes(o.keyword) && e.instancePath.startsWith(`${o.instancePath}/`)))
  )

  const sentences = outermost.map((e) => {
    const field = fieldOf(e.instancePath, asPath)
    const value = valueAt(data, e.instancePath)
    const at = field ? `${field} ` : ''
    switch (e.keyword) {
      case 'required':
        return `${field ? `${field} has` : 'has'} no "${e.params.missingProperty}"`
      case 'not': {
        const older = Object.keys(OLDER_KEYS).filter((key) => value && typeof value === 'object' && key in value)
        if (older.length) return `uses ${older.map((key) => `"${key}" (now "${OLDER_KEYS[key]}")`).join(', ')}`
        return `${at}is ${show(value)}, which is not allowed here`
      }
      case 'enum':
        return `${at}is ${show(value)}, not one of ${e.params.allowedValues.map(show).join(', ')}`
      case 'const':
        return `${at}is ${show(value)}, not ${show(e.params.allowedValue)}`
      case 'type':
        return `${at}is ${show(value)}, not ${[e.params.type].flat().join(' or ')}`
      case 'pattern':
        return `${at}is ${show(value)}, not ${PATTERN_RULES[e.params.pattern] ?? `of the form ${e.params.pattern}`}`
      case 'minItems':
      case 'maxItems':
        return `${at}has ${value.length} items, not ${e.keyword === 'minItems' ? 'at least' : 'at most'} ${e.params.limit}`
      case 'minLength':
        return `${at}is empty`
      case 'propertyNames':
        return `${field ? `${field} has` : 'has'} a key "${e.params.propertyName}" it can't have`
      case 'additionalProperties':
        return `${field ? `${field} has` : 'has'} a key "${e.params.additionalProperty}" it can't have`
      case 'anyOf':
      case 'oneOf':
        return `${at}is ${show(value)}, which circulatory_autogen doesn't read`
      default:
        return `${at}${e.message}`
    }
  })
  return [...new Set(sentences)]
}

function entryLabel(entry, index, noun) {
  const name = noun === 'record' ? entry?.name : [entry?.module_type, entry?.module_subtype].filter(Boolean).join(' ')
  return `${noun} ${index + 1}${name ? ` (${name})` : ''}`
}

/** Whether a config entry is a supermodule's: CA tells the kinds apart by the format or the submodule versions. */
const isSupermodule = (entry) => entry?.module_format === 'supermodule' || Array.isArray(entry?.submodule_versions)

/**
 * The schema's problems with one module config entry: none when it is exactly one kind of entry (the schema's oneOf),
 * else the problems of the kind its shape says it is.
 */
function configEntryProblems(entry) {
  const component = validateComponentEntry(entry)
  const supermodule = validateSupermoduleEntry(entry)
  if (component !== supermodule) return []
  if (component) return ['is both a component and a supermodule entry']
  return describe((isSupermodule(entry) ? validateSupermoduleEntry : validateComponentEntry).errors, entry)
}

function arrayRecordProblems(records) {
  if (validateModuleArray(records)) return new Map()
  const byRecord = new Map()
  for (const e of validateModuleArray.errors) {
    const [, index, ...rest] = e.instancePath.split('/')
    const errors = byRecord.get(Number(index)) ?? []
    errors.push({ ...e, instancePath: rest.length ? `/${rest.join('/')}` : '' })
    byRecord.set(Number(index), errors)
  }
  return new Map([...byRecord].map(([index, errors]) => [index, describe(errors, records[index])]))
}

/**
 * The problems physiome_schemas finds in a module config, module array or parameters file, one line per problem
 * naming the entry or record it is in (a parameter by its path), or [] when the file passes.
 * @param {'config'|'array'|'parameters'} kind
 * @param {unknown} data - The parsed file.
 * @returns {string[]}
 */
export function schemaProblems(kind, data) {
  if (kind === 'parameters') return validateParameters(data) ? [] : describe(validateParameters.errors, data, true)
  if (!Array.isArray(data)) return ['is not a list']
  const noun = kind === 'config' ? 'entry' : 'record'
  const byIndex = kind === 'config' ? new Map(data.map((entry, index) => [index, configEntryProblems(entry)])) : arrayRecordProblems(data)
  return [...byIndex].flatMap(([index, sentences]) => sentences.map((sentence) => `${entryLabel(data[index], index, noun)} ${sentence}`))
}

/**
 * Throws when physiome_schemas refuses the file, naming its first few problems.
 * @param {'config'|'array'|'parameters'} kind
 * @param {unknown} data
 * @param {string} [fileLabel] - How the error names the file, e.g. 'This module config'; without it the message
 *   starts "doesn't follow", for a caller that names the file itself.
 */
export function assertSchema(kind, data, fileLabel) {
  const problems = schemaProblems(kind, data)
  if (!problems.length) return
  const listed = problems.slice(0, MAX_LISTED).join('; ')
  const more = problems.length > MAX_LISTED ? `; and ${problems.length - MAX_LISTED} more` : ''
  const subject = fileLabel ? `${fileLabel} ` : ''
  throw new Error(`${subject}doesn't follow physiome_schemas ${PHYSIOME_SCHEMAS.tag}, which circulatory_autogen reads: ${listed}${more}.`)
}
