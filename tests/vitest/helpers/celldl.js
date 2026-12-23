import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { createPinia, setActivePinia } from 'pinia'

import { convertCelldl } from '../../../src/services/celldl/convert.js'
import { mintDocumentUri } from '../../../src/services/celldl/documentUri.js'
import { buildInstance } from '../../../src/services/import/buildWorkflow.js'
import { analyzeMathXml } from '../../../src/services/math/analyzeMath.js'
import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { generateFlattenedModel } from '../../../src/utils/cellml.js'
import { withHappyDom } from './happyDom.js'

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/celldl')

/**
 * Reads a CellDL document from `tests/vitest/fixtures/celldl`.
 *
 * @param {string} name The file's name.
 * @returns {string}
 */
export const celldlFixture = (name) => fs.readFileSync(path.join(fixtures, name), 'utf8')

/**
 * Gives a `node` environment xmldom's DOMParser and XMLSerializer, which keep the CDATA a CellDL document holds its
 * Turtle in, where it has none of its own.
 */
export function installXmldom() {
  globalThis.DOMParser ??= DOMParser
  globalThis.XMLSerializer ??= XMLSerializer
}

/**
 * Converts a CellDL document into a module named `name`, in a fresh library, and flattens one instance of it, placed
 * as dropping the module places it.
 *
 * @param {string} celldl The document's text.
 * @param {string} name The module's and its file's name.
 * @returns {Promise<{ result: object, flat: string, node: object }>} The conversion's result, the flattened CellML
 *   and the instance.
 */
export async function convertAndFlatten(celldl, name) {
  const mathRef = `${name}.cellml:${name}`
  const result = await convertCelldl(celldl, { documentUri: mintDocumentUri(mathRef), componentName: name })
  setActivePinia(createPinia())
  const store = useLibraryStore()
  store.addUnitsFile({ componentFile: `${name}.cellml`, model: result.unitsModel })
  store.addMathFile(`${name}.cellml`, result.components)
  const module = [...store.availableModules.values()].find((candidate) => candidate.mathRef === mathRef)
  const analysis = analyzeMathXml(store.availableMath.get(mathRef))
  const node = buildInstance(
    'n1',
    `${name}_1`,
    'instanceNode',
    module,
    [],
    null,
    analysis,
    store.getMathDefaults(mathRef),
  )
  const flat = await withHappyDom(async () => (await generateFlattenedModel([node], [], store)).text())
  return { result, flat, node }
}
