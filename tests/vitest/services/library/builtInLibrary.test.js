import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { registerBuiltInLibrary } from '../../../../src/services/library/builtInLibrary.js'

const filesIn = (folder, extension) =>
  readdirSync(resolve('src/assets', folder)).filter((name) => name.endsWith(extension))
const modules = filesIn('modules', '.cellml')
const units = filesIn('units', '.cellml')
const configs = filesIn('module_configs', '.json')

describe('registerBuiltInLibrary', () => {
  it("loads PhLynx's own modules and units without displacing loaded units, and adds every module config", async () => {
    const loadCellMLData = vi.fn(async () => ({ ok: true }))
    const libraryStore = { addConfigFile: vi.fn() }
    await registerBuiltInLibrary({ loadCellMLData, libraryStore })
    const loaded = loadCellMLData.mock.calls.map(([, name, options]) => [name, options])
    expect(loaded).toEqual([...modules, ...units].map((name) => [name, { notify: false, replaceUnits: false }]))
    expect(modules).toEqual(['ghost_modules.cellml', 'template_modules.cellml'])
    expect(libraryStore.addConfigFile.mock.calls.map(([name]) => name)).toEqual(configs)
  })

  it('logs the files that failed to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const loadCellMLData = vi.fn(async (content, name) => ({ ok: name !== modules[0] }))
    await registerBuiltInLibrary({ loadCellMLData, libraryStore: { addConfigFile: vi.fn() } })
    expect(error).toHaveBeenCalledWith('Built-in library files failed to load:', [modules[0]])
    error.mockRestore()
  })
})
