import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/utils/notify', () => ({ notify: { success: vi.fn(), warning: vi.fn() } }))

import { registerBuiltInLibrary } from '../../../../src/services/library/builtInLibrary.js'
import { notify } from '../../../../src/utils/notify'

const filesIn = (folder, extension) =>
  readdirSync(resolve('src/assets', folder)).filter((name) => name.endsWith(extension))
const modules = filesIn('modules', '.cellml')
const units = filesIn('units', '.cellml')
const configs = filesIn('module_configs', '.json')

beforeEach(() => vi.clearAllMocks())

describe('registerBuiltInLibrary', () => {
  it('loads every bundled module and units file, and adds every module config', async () => {
    const loadCellMLData = vi.fn(async () => ({ ok: true }))
    const libraryStore = { addConfigFile: vi.fn() }
    await registerBuiltInLibrary({ loadCellMLData, libraryStore })
    const loaded = loadCellMLData.mock.calls.map(([, name, options]) => [name, options])
    expect(loaded).toEqual([
      ...modules.map((name) => [name, { notify: false }]),
      ...units.map((name) => [name, { notify: false, replaceUnits: false }]),
    ])
    expect(libraryStore.addConfigFile.mock.calls.map(([name]) => name)).toEqual(configs)
    expect(notify.success).toHaveBeenCalledWith({
      title: 'Resource Loading',
      message: `Successfully loaded ${modules.length + units.length} files.`,
    })
    expect(notify.warning).not.toHaveBeenCalled()
  })

  it('says how many failed to load', async () => {
    const loadCellMLData = vi.fn(async (content, name) => ({ ok: name !== modules[0] }))
    await registerBuiltInLibrary({ loadCellMLData, libraryStore: { addConfigFile: vi.fn() } })
    expect(notify.warning).toHaveBeenCalledWith({ title: 'Resource Loading', message: '1 file failed to load.' })
  })
})
