import JSZip from 'jszip'
import Papa from 'papaparse'

import { IMPORT_KEYS, IMPORT_LABELS, RELEVANT_EXTENSIONS, TTL_FILE_TYPES } from './constants'
import { isCellMLInBackground } from '../services/libcellml/cellmlImport'
import { csvToParameterFile, parseParametersJson } from './parameters/parse'
import { readSidecarComponent } from '../services/annotations/sidecarFiles'
import { KIND_TERMS_TEXT } from '../services/annotations/sidecar'
import { findModule, sanitiseNamespace } from './namespaces'
import { readFileAsArrayBuffer, readFileAsText } from './misc'

/** Columns an instance array CSV must have. */
const INSTANCE_ARRAY_COLUMNS = ['name', 'module_type', 'module_subtype', 'inp_instances', 'out_instances']

/** Columns a parameters CSV must have. */
const PARAMETER_COLUMNS = ['variable_name', 'units', 'value', 'data_reference']

/** Keys each module configuration object must have, as in circulatory_autogen's module config schema. */
const MODULE_CONFIG_KEYS = ['module_subtype', 'module_type', 'component_file', 'component_type']

/** Whether a config entry is a supermodule's, which CA recognises by its format or its submodule versions. */
const isSupermoduleEntry = (entry) => entry?.module_format === 'supermodule' || Array.isArray(entry?.submodule_versions)

/**
 * Builds a format error naming the required fields a file lacks, or null when none are missing.
 * Files with none of the required fields are marked `unrelated`.
 * @param {string} description - What the file failed to be, e.g. 'instance array file'.
 * @param {string[]} required - Required column or key names.
 * @param {string[]} present - Column or key names the file actually has.
 * @param {string} fieldNoun - 'columns' or 'keys'.
 * @returns {Error|null}
 */
function missingFieldsError(description, required, present, fieldNoun) {
  const missing = required.filter((name) => !present.includes(name))
  if (!missing.length) return null
  return Object.assign(new Error(`Invalid ${description} format. Missing ${fieldNoun}: ${missing.join(', ')}.`), {
    unrelated: missing.length === required.length,
  })
}

/**
 * Returns the lower-case extension of a file name, including the dot.
 * @param {string} filename
 * @returns {string}
 */
export function extensionOf(filename) {
  const dot = filename.lastIndexOf('.')
  return dot === -1 ? '' : filename.slice(dot).toLowerCase()
}

export function hasRelevantExtension(filename) {
  return RELEVANT_EXTENSIONS.has(extensionOf(filename))
}

/**
 * Folders an import leaves out, beside any whose name starts with a dot. `__MACOSX` holds the file metadata macOS
 * adds when it zips a folder; it is left out of folder imports too, so a zip and its unpacked folder import alike.
 */
const IGNORED_NAMES = Object.freeze(['node_modules', '__MACOSX'])

/**
 * Whether an import leaves a file or folder out: some segment of its path is hidden, its name starting with a dot,
 * or is one of the ignored names.
 *
 * @param {string[]} segments - The path's folder and file names; a walk that skips as it goes passes just the name.
 * @returns {boolean}
 */
export function isIgnoredPath(segments) {
  return segments.some((segment) => segment.startsWith('.') || IGNORED_NAMES.includes(segment))
}

export function readEntries(dirReader) {
  return new Promise((resolve, reject) => dirReader.readEntries(resolve, reject))
}

export function fileFromEntry(fileEntry) {
  return new Promise((resolve, reject) => fileEntry.file(resolve, reject))
}

export async function collectEntry(entry, path, depth, maxDepth, results) {
  if (!entry || depth > maxDepth) return
  if (isIgnoredPath([entry.name])) return

  const fullPath = path ? `${path}/${entry.name}` : entry.name

  if (entry.isFile) {
    if (!hasRelevantExtension(entry.name)) return
    try {
      const file = await fileFromEntry(entry)
      results.push({ file, path: fullPath })
    } catch {
      // Unreadable file — skip it rather than aborting the whole drop.
    }
  } else if (entry.isDirectory) {
    const reader = entry.createReader()
    // readEntries only returns a batch at a time; must be called
    // repeatedly until it resolves an empty array.
    let batch
    do {
      batch = await readEntries(reader)
      for (const child of batch) {
        await collectEntry(child, fullPath, depth + 1, maxDepth, results)
      }
    } while (batch.length > 0)
  }
}

/**
 * Checks that the library has a module, and its math, for every instance array row.
 *
 * @param {Object[]} requestedModules - Instance array rows.
 * @param {{ availableModules: Map, availableMath: Map }} store
 * @param {Object} [options]
 * @param {string|null} [options.preferredNamespace] - The namespace the instance array targets (see findModule).
 * @returns {{ warnings: string[], resourcesAreLoaded: boolean, missingResources: { modules: Set<string>,
 *   math: Set<string>, ambiguous: Map<string, string[]> } }} `modules` and `ambiguous` are keyed
 *   `type:subtype`, as the rows name them; `ambiguous` gives the namespaces that each define one.
 */
export const checkResourcesAreLoaded = (requestedModules, store, { preferredNamespace = null } = {}) => {
  const warnings = []
  const missingResources = {
    modules: new Set(),
    math: new Set(),
    ambiguous: new Map(),
  }

  if (!requestedModules || requestedModules.length === 0) {
    warnings.push('No modules specified in the instance array file.')
  }

  for (const row of requestedModules) {
    const moduleRef = `${row.module_type}:${row.module_subtype}`
    const { module, ambiguous } = findModule(store.availableModules, row.module_type, row.module_subtype, preferredNamespace)
    if (ambiguous.length) {
      missingResources.ambiguous.set(moduleRef, ambiguous)
    } else if (!module) {
      missingResources.modules.add(moduleRef)
    } else if (!store.availableMath.has(module.mathRef)) {
      missingResources.math.add(module.mathRef)
    }
  }

  // Generate warnings
  if (missingResources.modules.size > 0) {
    warnings.push(`Missing modules: ${[...missingResources.modules].join(', ')}`)
  }

  for (const [moduleRef, namespaces] of missingResources.ambiguous) {
    warnings.push(`${moduleRef} is defined in several namespaces (${namespaces.join(', ')}); choose the one this instance array uses.`)
  }

  if (missingResources.math.size > 0) {
    warnings.push(`Missing math: ${[...missingResources.math].join(', ')}`)
  }

  return {
    warnings,
    resourcesAreLoaded: warnings.length === 0,
    missingResources,
  }
}

const parseInstanceArray = (file, libraryStore = null) => {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (header) => header.trim(),
      transform: (v) => v.trim(),
      complete: (results) => {
        const schemaError = missingFieldsError('instance array file', INSTANCE_ARRAY_COLUMNS, results.meta.fields, 'columns')
        if (schemaError) {
          reject(schemaError)
          return
        }
        if (!results.data?.length) {
          reject(new Error('Instance array file has no rows.'))
          return
        }
        resolve(instanceArrayResult(results.data, libraryStore))
      },
      error: (err) => reject(err),
    })
  })
}

/** Keys of CA's older vessel arrays, which it refuses. */
const LEGACY_ARRAY_KEYS = ['vessel_type', 'BC_type', 'inp_vessels', 'out_vessels', 'instance']

/** Keys of hierarchical (super-module) records, which PhLynx can't build yet. */
const HIERARCHICAL_ARRAY_KEYS = ['per_submodule_inputs', 'per_submodule_outputs']

/** Keys that mark a JSON record as a module config or port definition rather than an instance. */
const CONFIG_RECORD_KEYS = ['component_file', 'entrance_ports', 'exit_ports', 'general_ports']

/**
 * Checks whether parsed JSON looks like a module array: an array whose first record has a name and no config keys.
 * @param {unknown} parsed
 * @returns {boolean}
 */
function isModuleArrayShape(parsed) {
  const first = Array.isArray(parsed) ? parsed[0] : null
  return !!first && typeof first === 'object' && 'name' in first && !CONFIG_RECORD_KEYS.some((key) => key in first)
}

/** Each connection list's key for the port types its entries name, as CA keeps them. */
const PORT_TYPES_KEYS = { inp_instances: 'inp_port_types', out_instances: 'out_port_types' }

/**
 * Reads a module array instance list (array, space-separated string or null): its names in the CSV's space-separated
 * form, and the port types of each entry that is a connection object, `{"name": ..., "port_types": [...]}`.
 * @param {Array<string|Object>|string|null|undefined} list
 * @param {string} where - The list, for errors.
 * @returns {{ names: string, portTypes: Object<string, string[]> }}
 */
function readInstanceList(list, where) {
  const portTypes = {}
  if (list == null) return { names: '', portTypes }
  const entries = Array.isArray(list) ? list : String(list).trim().split(/\s+/)
  const names = entries.map((entry) => {
    if (!entry || typeof entry !== 'object') return String(entry ?? '').trim()
    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
    if (!name) throw new Error(`A connection in ${where} has no name.`)
    if (entry.port_types === undefined) return name
    const types = entry.port_types
    if (!Array.isArray(types) || !types.length || !types.every((type) => typeof type === 'string' && type.trim())) {
      throw new Error(`The port_types of '${name}' in ${where} must be a list of one or more port types.`)
    }
    portTypes[name] = [...new Set(types.map((type) => type.trim()))]
    return name
  })
  return { names: names.filter(Boolean).join(' '), portTypes }
}

function hierarchicalError(found, name) {
  return new Error(`PhLynx doesn't currently support hierarchical model structures (found ${found} on instance '${name}').`)
}

/**
 * Normalises module array JSON records to the rows the CSV parser gives: trimmed strings, with the instance lists
 * space-joined and the port types they name in `inp_port_types` and `out_port_types`, by neighbour. `phlynx_*` keys are
 * dropped.
 * @param {Object[]} records
 * @returns {Object[]}
 */
export function moduleArrayRows(records) {
  return records.map((record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Instance array records must be objects.')
    const name = String(record?.name ?? '').trim()
    const legacy = LEGACY_ARRAY_KEYS.find((key) => key in record)
    if (legacy) throw new Error(`Instance array uses older vessel-array keys (found ${legacy} on instance '${name}'). Rename them to the module array keys.`)
    const nested = HIERARCHICAL_ARRAY_KEYS.find((key) => key in record)
    if (nested) throw hierarchicalError(nested, name)

    const row = {}
    for (const [key, value] of Object.entries(record)) {
      if (key.startsWith('phlynx_')) continue
      if (key === 'inp_instances' || key === 'out_instances') {
        const { names, portTypes } = readInstanceList(value, `the ${key} of instance '${name}'`)
        row[key] = names
        if (Object.keys(portTypes).length) row[PORT_TYPES_KEYS[key]] = portTypes
        const path = row[key].split(' ').find((other) => other.includes('/'))
        if (path) throw hierarchicalError(path, name)
      } else if (value !== null && typeof value !== 'object') {
        row[key] = String(value).trim()
      }
    }
    if (name.includes('/')) throw hierarchicalError(name, name)
    row.inp_instances ??= ''
    row.out_instances ??= ''
    const schemaError = missingFieldsError('instance array file', INSTANCE_ARRAY_COLUMNS, Object.keys(row), 'keys')
    if (schemaError) throw schemaError
    return row
  })
}

/**
 * Resolves parsed instance array rows, with readiness when a library store is given.
 * @param {Object[]} data
 * @param {Object|null} libraryStore
 * @returns {{ data: Object[], completionStatus: Object|null }}
 */
function instanceArrayResult(data, libraryStore) {
  return { data, completionStatus: libraryStore ? checkResourcesAreLoaded(data, libraryStore) : null }
}

/**
 * Parses a CA module array JSON file (a list of instance records) into the CSV parser's row shape.
 * @param {File} file
 * @param {Object} [libraryStore]
 * @returns {Promise<{ data: Object[], completionStatus: Object|null }>}
 */
const parseInstanceArrayJson = async (file, libraryStore = null) => {
  const parsed = JSON.parse(await readFileAsText(file))
  if (!Array.isArray(parsed)) {
    throw Object.assign(new Error('Instance array file must be an array of instance records.'), { unrelated: true })
  }
  if (parsed.length === 0) throw new Error('Instance array file has no rows.')
  if (!isModuleArrayShape(parsed)) {
    throw Object.assign(new Error('Invalid instance array file format. Records need a name.'), { unrelated: true })
  }
  return instanceArrayResult(moduleArrayRows(parsed), libraryStore)
}

/**
 * Parses an instance array file, JSON or CSV by its extension.
 * @param {File} file
 * @param {Object} [libraryStore]
 * @returns {Promise<{ data: Object[], completionStatus: Object|null }>}
 */
export const parseInstanceArrayFile = (file, libraryStore = null) =>
  extensionOf(file?.name ?? '') === '.json' ? parseInstanceArrayJson(file, libraryStore) : parseInstanceArray(file, libraryStore)

const parseConfigJson = async (file) => {
  const parsed = JSON.parse(await readFileAsText(file))
  if (!Array.isArray(parsed)) {
    throw Object.assign(new Error('Config file must be an array of configuration objects.'), { unrelated: true })
  }
  if (parsed.length === 0) {
    throw new Error('Config file must be a non-empty array of configuration objects.')
  }
  if (isModuleArrayShape(parsed)) {
    throw Object.assign(new Error('This is an instance array, not a module configuration file.'), { unrelated: true })
  }
  const components = parsed.filter((entry) => !isSupermoduleEntry(entry))
  if (components.length === 0) throw new Error('Config file has no component entries; supermodule entries are not read here.')
  const schemaError = missingFieldsError('module configuration file', MODULE_CONFIG_KEYS, Object.keys(components[0] ?? {}), 'keys')
  if (schemaError) throw schemaError
  return components
}

export const parseParametersFile = (file) => {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,

      complete: (results) => {
        const schemaError = missingFieldsError('parameter file', PARAMETER_COLUMNS, results.meta.fields, 'columns')
        if (schemaError) {
          reject(schemaError)
          return
        }

        const cleanData = results.data.filter((row) => {
          return row.variable_name && !row.variable_name.trim().startsWith('#')
        })
        if (cleanData.length === 0) {
          reject(new Error('Parameter file has no parameter rows.'))
          return
        }

        resolve(cleanData)
      },

      error: (err) => reject(err),
    })
  })
}

/**
 * Reads a parameters file, JSON or CSV, into one shape.
 *
 * @param {File|string} input - The file, or its text.
 * @param {string} [fileName] - The file's name, when `input` is text.
 * @returns {Promise<import('./parameters/parse').ParameterFile>} A `<variable>_<instance>` CSV keeps its rows.
 */
export const parseParameters = async (input, fileName) => {
  // An import field's parser is also given the library store, after the file.
  const name = typeof fileName === 'string' ? fileName : (input?.name ?? '')
  return extensionOf(name) === '.json'
    ? parseParametersJson(input, name)
    : csvToParameterFile(await parseParametersFile(input), name)
}

const parseCellML = async (file) => {
  const content = await readFileAsText(file)
  if (!(await isCellMLInBackground(content))) {
    // Files without the CellML namespace are some other XML, not broken CellML.
    throw Object.assign(new Error('Invalid CellML file.'), { unrelated: !/cellml\.org\/cellml/.test(content) })
  }
  return content
}

/** The metadata element a CellDL document keeps its BG-RDF Turtle in. */
const CELLDL_METADATA = /<metadata\b[^>]*\bid\s*=\s*["']celldl-rdf-metadata["']/

/**
 * Checks whether text is a CellDL document: an SVG with CellDL's RDF metadata. Read as text, as
 * some DOM parsers drop the CDATA the metadata is in.
 *
 * @param {string} content
 * @returns {boolean}
 */
function isCelldl(content) {
  return typeof content === 'string' && /<svg\b/.test(content) && CELLDL_METADATA.test(content)
}

const parseCelldl = async (file) => {
  const content = await readFileAsText(file)
  if (!isCelldl(content)) {
    // An SVG without CellDL's metadata is a drawing, not a broken diagram.
    throw Object.assign(new Error('Invalid CellDL file: it has no CellDL metadata.'), { unrelated: !/<svg\b/.test(content) })
  }
  return content
}

const acceptOf = (fileTypes) => fileTypes.flatMap((type) => Object.values(type.accept).flat()).join(', ')

/**
 * Reads a module sidecar: Turtle annotating one math component.
 *
 * @param {File} file
 * @returns {Promise<{ text: string, mathRef: string }>} mathRef is the component the sidecar annotates.
 */
const parseSidecarFile = async (file) => {
  const text = await readFileAsText(file)
  let component
  try {
    component = await readSidecarComponent(text)
  } catch (error) {
    throw new Error(`Invalid Turtle: ${error.message}`)
  }
  if (!component) throw new Error(`No single annotated component (${KIND_TERMS_TEXT}) found.`)
  return { text, mathRef: component.mathRef }
}

const parseOMEX = async (file) => {
  // Basic validation for OMEX (COMBINE Archive)
  if (!file.name.endsWith('.omex') && !file.name.endsWith('.zip')) throw new Error('Invalid OMEX file.')
  return readFileAsArrayBuffer(file)
}

export function createDynamicFields(completionStatus) {
  const fields = []

  if (completionStatus.missingResources.math?.size > 0) {

    fields.push({
      key: IMPORT_KEYS.CELLML_FILE,
      label: IMPORT_LABELS.CELLML_FILE,
      required: true,
      accept: '.cellml, .xml',
      parser: parseCellML,
      processUpload: 'cellml',
    })
  }

  if (completionStatus.missingResources.modules?.size > 0) {
    fields.push({
      key: IMPORT_KEYS.MODULE_CONFIG,
      label: IMPORT_LABELS.MODULE_CONFIG,
      required: true,
      accept: '.json',
      parser: parseConfigJson,
      processUpload: 'config',
    })
  }

  return fields
}

const configs = {
  [IMPORT_KEYS.INSTANCE_ARRAY]: {
    title: 'Import Instance Array File',
    fields: [
      {
        key: IMPORT_KEYS.INSTANCE_ARRAY,
        label: IMPORT_LABELS.INSTANCE_ARRAY,
        accept: '.csv, .json',
        limit: 1,
        required: true,
        parser: parseInstanceArrayFile,
        isDynamic: true,
      },
      {
        key: IMPORT_KEYS.PARAMETER,
        label: IMPORT_LABELS.PARAMETER,
        accept: '.json, .csv',
        required: false,
        parser: parseParameters,
      },
    ],
  },
  [IMPORT_KEYS.MODULE_CONFIG]: {
    title: 'Import CellML Module Configuration',
    fields: [
      {
        key: IMPORT_KEYS.MODULE_CONFIG,
        label: IMPORT_LABELS.MODULE_CONFIG,
        accept: '.json',
        parser: parseConfigJson,
      },
    ],
  },
  [IMPORT_KEYS.CELLML_FILE]: {
    title: 'Import CellML File',
    fields: [
      {
        key: IMPORT_KEYS.CELLML_FILE,
        label: IMPORT_LABELS.CELLML_FILE,
        required: true,
        accept: '.cellml, .xml',
        parser: parseCellML,
      },
    ],
  },
  [IMPORT_KEYS.CELLDL_FILE]: {
    title: 'Import CellDL Diagram',
    fields: [
      {
        key: IMPORT_KEYS.CELLDL_FILE,
        label: IMPORT_LABELS.CELLDL_FILE,
        required: true,
        accept: '.celldl',
        parser: parseCelldl,
      },
    ],
  },
  [IMPORT_KEYS.PARAMETER]: {
    title: 'Import Parameter Configuration',
    fields: [
      {
        key: IMPORT_KEYS.PARAMETER,
        label: IMPORT_LABELS.PARAMETER,
        accept: '.json, .csv',
        parser: parseParameters,
      },
    ],
  },
  [IMPORT_KEYS.TURTLE]: {
    title: 'Import Module Annotations',
    fields: [
      {
        key: IMPORT_KEYS.TURTLE,
        label: IMPORT_LABELS.TURTLE,
        accept: acceptOf(TTL_FILE_TYPES),
        required: true,
        parser: parseSidecarFile,
      },
    ],
  },
  [IMPORT_KEYS.OMEX]: {
    title: 'Import COMBINE Archive (OMEX)',
    fields: [
      {
        key: IMPORT_KEYS.OMEX,
        label: IMPORT_LABELS.OMEX,
        accept: '.omex, .zip',
        parser: parseOMEX,
      },
    ],
  },
}

export function getImportConfig(type) {
  return configs[type] || null
}

const isZip = (name) => name.toLowerCase().endsWith('.zip')

/**
 * Lists the relevant files inside a zip, with paths relative to the zip's root, so a zipped
 * module repository resolves its CellML imports as the unzipped folder would. A path's first
 * folder names the files' namespace; when the zip has no single top folder, the zip's own name does.
 *
 * @param {File} zipFile
 * @returns {Promise<{ file: File, path: string }[]>}
 */
async function entriesFromZip(zipFile) {
  const archive = await JSZip.loadAsync(zipFile)
  const results = []
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue
    const segments = entry.name.split('/')
    const name = segments.at(-1)
    if (isIgnoredPath(segments)) continue
    if (!hasRelevantExtension(name)) continue
    results.push({ file: new File([await entry.async('blob')], name), path: entry.name })
  }
  const tops = new Set(results.map(({ path }) => (path.includes('/') ? path.slice(0, path.indexOf('/')) : null)))
  if (tops.size === 1 && !tops.has(null)) return results
  const stem = sanitiseNamespace((zipFile.name ?? 'archive').replace(/\.zip$/i, '')) || 'archive'
  return results.map(({ file, path }) => ({ file, path: `${stem}/${path}` }))
}

/**
 * Reads the files of a drop, walking folders and opening zips.
 *
 * @param {DataTransfer} dataTransfer
 * @param {Object} [options]
 * @param {number} [options.maxDepth] - Folder levels below a dropped folder to walk; deep enough for
 *   a module repository with its CellML one level down (`CellML/math/x.cellml`).
 * @returns {Promise<{ file: File, path: string }[]>}
 */
export async function filesFromDataTransfer(dataTransfer, { maxDepth = 4 } = {}) {
  const items = dataTransfer?.items
  const results = []

  const supportsEntries = items && items.length > 0 && typeof items[0]?.webkitGetAsEntry === 'function'

  /** Adds a loose file: a zip's contents, or the file itself when it is of a kind imported. */
  const addFile = async (file) => {
    if (!file) return
    if (isZip(file.name)) {
      results.push(...(await entriesFromZip(file)))
    } else if (hasRelevantExtension(file.name)) {
      results.push({ file, path: file.name })
    }
  }

  if (supportsEntries) {
    // Every item is read now, as the drop's items are only readable during the event. An item with no entry, such
    // as a file a script put in the DataTransfer, is read as a file.
    const dropped = Array.from(items).map((item) => ({
      entry: item.webkitGetAsEntry?.() ?? null,
      file: item.kind === 'file' ? item.getAsFile?.() ?? null : null,
    }))

    for (const { entry, file } of dropped) {
      if (!entry) {
        await addFile(file)
      } else if (entry.isFile && isZip(entry.name)) {
        results.push(...(await entriesFromZip(await fileFromEntry(entry))))
      } else {
        await collectEntry(entry, '', 0, maxDepth, results)
      }
    }
    return results
  }

  for (const file of Array.from(dataTransfer?.files || [])) await addFile(file)
  return results
}
