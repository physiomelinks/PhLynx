// @vitest-environment node
// The CellDL editor and converter are megabytes of lazy chunks: only the CellDL service and its
// components may name them, and those import them dynamically, so the main bundle never holds them.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../../../../src')
// The live conversion's worker is a bundle of its own, so may import them statically.
const ALLOWED = ['services/celldl/', 'components/celldl/', 'workers/celldlConvertWorker.js']
const PACKAGES = ['@celldl/editor', '@physiomelinks/bg2cellml']

/** `import … from '<pkg>'`, `import '<pkg>'` or `export … from '<pkg>'`, for a package or its subpaths. */
const STATIC_IMPORT = new RegExp(
  String.raw`^\s*(?:import|export)\s+(?:[^'"()]*?\bfrom\s+)?['"](?:${PACKAGES.map((name) => name.replace('/', '\\/')).join('|')})(?:\/[^'"]*)?['"]`,
  'm',
)

/** Every source file under `dir`, relative to src. */
async function sourceFiles(dir = SRC) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return sourceFiles(full)
      return /\.(js|mjs|ts|vue)$/.test(entry.name) ? [path.relative(SRC, full).split(path.sep).join('/')] : []
    }),
  )
  return nested.flat()
}

/** The files, relative to src, that import a CellDL package statically; read in parallel, not one at a time. */
async function staticImporters(files) {
  const texts = await Promise.all(files.map((file) => fs.promises.readFile(path.join(SRC, file), 'utf8')))
  return files.filter((_, i) => STATIC_IMPORT.test(texts[i]))
}

// Reading every source file can take seconds when they aren't cached and the rest of the suite is running.
describe('CellDL packages are only imported dynamically', { timeout: 30_000 }, () => {
  it('recognises static imports, not dynamic ones', () => {
    expect(STATIC_IMPORT.test("import { CellDLEditor } from '@celldl/editor'")).toBe(true)
    expect(STATIC_IMPORT.test("import '@celldl/editor/style.css'")).toBe(true)
    expect(STATIC_IMPORT.test('import {\n  Converter,\n} from "@physiomelinks/bg2cellml"')).toBe(true)
    expect(STATIC_IMPORT.test("export { Converter } from '@physiomelinks/bg2cellml'")).toBe(true)
    expect(STATIC_IMPORT.test("const editor = await import('@celldl/editor')")).toBe(false)
    expect(STATIC_IMPORT.test("defineAsyncComponent(() => import('@celldl/editor'))")).toBe(false)
  })

  it('has no static import of them outside the CellDL service and components', async () => {
    const files = (await sourceFiles()).filter((file) => !ALLOWED.some((dir) => file.startsWith(dir)))
    expect(await staticImporters(files)).toEqual([])
  })

  it('has none in the CellDL service either', async () => {
    const files = await sourceFiles(path.join(SRC, 'services/celldl'))
    expect(await staticImporters(files)).toEqual([])
  })
})
