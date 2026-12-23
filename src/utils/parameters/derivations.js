/**
 * Reads a study's derivations file, `<prefix>_derivations.json` beside its `<prefix>_parameters.json`, as libcuflynx
 * reads it: `{"derivations": [{name, inputs, outputs, cellml | python, fixed_constants}]}`, paths relative to the
 * file. PhLynx takes in the CellML derivations, with their CellML text, so the parameters they set show read-only and
 * the CA export writes them back; a Python derivation's outputs import as plain values.
 *
 * @typedef {{name: string, entry: Object, cellml: string}} Derivation - `entry` as the file writes it; `cellml` the
 *   text of the CellML file it names.
 * @typedef {{kind: 'derivations', ref: string, derivations: Derivation[], warnings: string[]}} DerivationsFile
 */
import { resolveHref } from '../../services/import/cellmlImports'

/** A derivations file's name ends so; its ref is the stem before. */
const DERIVATIONS_SUFFIX = /_derivations\.json$/i

/**
 * Whether a file name is a derivations file's.
 *
 * @param {string} fileName
 * @returns {boolean}
 */
export const isDerivationsFileName = (fileName) => DERIVATIONS_SUFFIX.test(fileName)

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Reads a derivations file and the CellML of each CellML derivation.
 *
 * @param {File|string} input - The file, or its text.
 * @param {string} path - Its path, which the CellML paths are relative to.
 * @param {import('../../services/import/cellmlImports').FileSource|null} source - Where the CellML files are read.
 * @returns {Promise<DerivationsFile>} Rejects for a file that is not a derivations file.
 */
export async function parseDerivationsJson(input, path, source) {
  const parsed = JSON.parse(typeof input === 'string' ? input : await input.text())
  if (!isObject(parsed) || !Array.isArray(parsed.derivations)) {
    throw new Error('not a derivations file (no `derivations` list)')
  }
  const file = {
    kind: 'derivations',
    ref: (path.split('/').pop() ?? '').replace(DERIVATIONS_SUFFIX, ''),
    derivations: [],
    warnings: [],
  }
  for (const entry of parsed.derivations) {
    if (!isObject(entry) || typeof entry.name !== 'string' || !isObject(entry.outputs)) {
      throw new Error('a derivation needs a `name` and its `outputs`')
    }
    const plain = `its outputs import as plain values`
    if (typeof entry.cellml !== 'string') {
      file.warnings.push(`derivation ${entry.name} is not CellML, which PhLynx does not run: ${plain}`)
      continue
    }
    const target = resolveHref(path, entry.cellml)
    const cellml = target.kind === 'path' ? await source?.read(target.path) : null
    if (typeof cellml !== 'string') {
      file.warnings.push(`derivation ${entry.name}: ${entry.cellml} not found, so ${plain}`)
      continue
    }
    file.derivations.push({ name: entry.name, entry, cellml })
  }
  return file
}

/**
 * Writes a derivations file's text and its CellML files, at paths relative to where the file is written.
 *
 * @param {Derivation[]} derivations
 * @param {string} fileName - Where the derivations file is written.
 * @returns {{text: string, files: Map<string, string>}} The file's text, and each CellML file by path.
 */
export function derivationsFiles(derivations, fileName) {
  const files = new Map()
  for (const { entry, cellml } of derivations) {
    const target = resolveHref(fileName, entry.cellml)
    if (target.kind === 'path') files.set(target.path, cellml)
  }
  const text = `${JSON.stringify({ derivations: derivations.map(({ entry }) => entry) }, null, 2)}\n`
  return { text, files }
}
