import { readFileSync } from 'fs'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/utils/notify', () => ({ notify: { warning: vi.fn(), info: vi.fn() } }))

import { useModuleCatalogueStore } from '../../../src/stores/moduleCatalogueStore'
import { notify } from '../../../src/utils/notify'

const REPO = 'tests/resources/library_repo/'
const URL = 'https://example.org/catalogue.json'
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/gh\/physiomelinks\/physiome-modules@([0-9a-f]{40})\/(.+)$/
const OLD = 'a'.repeat(40)

/** Serves the fixture catalogue and the test library repository at any commit, recording each request. */
function serve({ catalogue = true } = {}) {
  return vi.fn(async (url) => {
    if (url === URL) {
      return catalogue ? new Response(readFileSync(REPO + 'catalogue.json', 'utf8')) : new Response('', { status: 503 })
    }
    const path = url.match(CDN)?.[2]
    try {
      return new Response(readFileSync(REPO + path, 'utf8'))
    } catch {
      return new Response('', { status: 404 })
    }
  })
}

/** A library that keeps each config's module by ref, as libraryStore does, and records the CellML loaded. */
function fakeLibrary() {
  const availableModules = new Map()
  return {
    availableModules,
    addConfigFile: vi.fn((file, configs) => {
      for (const { module_type: type, module_subtype: subtype } of configs) {
        availableModules.set(`${type}:${subtype}`, { moduleRef: `${type}:${subtype}`, file })
      }
    }),
  }
}

let store, library, loadCellMLData, fetchImpl

async function start(options) {
  fetchImpl = serve(options)
  store.connect({ libraryStore: library, loadCellMLData, fetchImpl })
  return store.load({ url: URL, profile: 'default' }, { fetchImpl })
}

const requested = () => fetchImpl.mock.calls.map(([url]) => url.replace(CDN, '$2'))

beforeEach(() => {
  setActivePinia(createPinia())
  window.localStorage.clear()
  vi.clearAllMocks()
  store = useModuleCatalogueStore()
  library = fakeLibrary()
  loadCellMLData = vi.fn(async () => ({ ok: true }))
})

describe('starting', () => {
  it('reads only the catalogue and the templates, and lists the profile', async () => {
    expect(await start()).toBe(true)
    expect(requested()).toEqual([URL, 'manifests/template_modules.cellml'])
    expect(store.modules).toHaveLength(154)
    expect(library.availableModules.size).toBe(0)
    expect(store.source).toEqual({ profile: 'default', url: URL, cachedAt: null })
  })

  it('says it shows a kept copy when the catalogue cannot be reached', async () => {
    await start()
    expect(await start({ catalogue: false })).toBe(true)
    expect(store.source.cachedAt).not.toBeNull()
    expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('copy kept') }))
  })

  it('says so, and shows nothing of it, with no catalogue and no copy', async () => {
    expect(await start({ catalogue: false })).toBe(false)
    expect(store.modules).toEqual([])
    expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('no copy') }))
  })
})

describe('loading modules', () => {
  it("fetches a module's files at its commit only when asked, and fetches and loads each file once", async () => {
    await start()
    const heart = store.modules.filter(({ category }) => category === 'heart')
    await Promise.all([store.loadModules(heart), store.loadModules(heart)])
    expect(requested().filter((url) => url.startsWith('modules/'))).toEqual(['modules/heart.json', 'modules/heart_modules.cellml'])
    // The template, then the CellML file the heart versions share.
    expect(heart.length).toBeGreaterThan(1)
    expect(loadCellMLData.mock.calls.map(([, file]) => file)).toEqual(['template_modules.cellml', 'heart_modules.cellml'])
    expect(heart.every((module) => store.isLoaded(module))).toBe(true)
    expect(store.loading.size).toBe(0)
  })

  it("loads the versions an instance array's rows name, every version for a row without one", async () => {
    // A version per file, as physiome-modules has them.
    const SHA = 'c'.repeat(40)
    const version = (type, subtype) => ({
      id: `repo:${type}/${subtype}`,
      module_type: type,
      version: subtype,
      category: 'c',
      commit: SHA,
      github: 'o/r',
      files: { config: `${type}_${subtype}.json` },
    })
    const files = new Map()
    fetchImpl = vi.fn(async (url) => {
      const [, type, subtype] = url.match(/\/(\w+)_(\w+)\.json$/)
      files.set(url, true)
      return new Response(JSON.stringify([{ module_type: type, module_subtype: subtype }]))
    })
    store.connect({ libraryStore: library, loadCellMLData, fetchImpl })
    store.setCatalogue([version('a', 'x'), version('a', 'y'), version('b', 'x')], { profile: 'p', url: URL, cachedAt: null })
    const fetched = () => [...files.keys()].map((url) => url.split('/').pop()).sort()

    await store.loadModulesFor([{ module_type: 'a', module_subtype: 'y' }, { module_type: 'gone' }])
    expect(fetched()).toEqual(['a_y.json'])
    await store.loadModulesFor([{ module_type: 'a' }])
    expect(fetched()).toEqual(['a_x.json', 'a_y.json'])
  })

  it('names the modules it could not fetch, and fetches them again when asked', async () => {
    await start()
    const [module] = store.modules
    fetchImpl.mockImplementationOnce(async () => new Response('', { status: 503 }))
    await store.loadModules([module])
    expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining(module.id) }))
    expect(store.isLoaded(module)).toBe(false)
    await store.loadModules([module])
    expect(store.isLoaded(module)).toBe(true)
  })
})

describe('pins', () => {
  it('pins the catalogue modules a workspace uses, at the commits they were fetched at', async () => {
    await start()
    await store.loadModulesFor([{ module_type: 'heart', module_subtype: 'vp' }])
    expect(store.pinsFor(['heart:vp', 'heart:vp', 'mine:x'])).toEqual([
      {
        moduleRef: 'heart:vp',
        id: 'physiome-modules:heart/vp',
        github: 'physiomelinks/physiome-modules',
        commit: 'c'.repeat(40),
        files: { config: 'modules/heart.json', cellml: 'modules/heart_modules.cellml' },
      },
    ])
  })

  it('pins every module a fetched config file gives that the catalogue lists from that file', async () => {
    await start()
    await store.loadModules([store.byRef.get('heart:vp')])
    expect(store.pinsFor(['heart_new_valve:vp']).map(({ id }) => id)).toEqual(['physiome-modules:heart_new_valve/vp'])
  })

  it('fetches a pinned module the workspace lacks at its pinned commit, and says the catalogue lists a newer one', async () => {
    await start()
    const pin = { ...store.pinsFor([])[0], ...pinOf(store.byRef.get('heart:vp')), commit: OLD }
    await store.restorePins([pin])
    expect(fetchImpl.mock.calls.map(([url]) => url)).toContain(
      `https://cdn.jsdelivr.net/gh/physiomelinks/physiome-modules@${OLD}/modules/heart.json`
    )
    expect(store.pinsFor(['heart:vp'])[0].commit).toBe(OLD)
    expect(notify.info).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/^This workspace uses 1 module at .*heart\/vp/) })
    )
  })

  it("keeps a pinned module the workspace's library already holds, fetching nothing", async () => {
    await start()
    library.availableModules.set('heart:vp', { moduleRef: 'heart:vp' })
    const before = fetchImpl.mock.calls.length
    await store.restorePins([pinOf(store.byRef.get('heart:vp'))])
    expect(fetchImpl.mock.calls.length).toBe(before)
    expect(notify.info).not.toHaveBeenCalled()
  })

  it("forgets the last workspace's pins, and skips anything that is not a pin", async () => {
    await start()
    await store.loadModulesFor([{ module_type: 'heart', module_subtype: 'vp' }])
    await store.restorePins([{ moduleRef: 'x:y' }, 'junk'])
    await store.restorePins(undefined)
    expect(store.pinsFor(['heart:vp', 'x:y'])).toEqual([])
  })
})

function pinOf(module) {
  return {
    moduleRef: `${module.module_type}:${module.version}`,
    id: module.id,
    github: module.github,
    commit: module.commit,
    files: module.files,
  }
}
