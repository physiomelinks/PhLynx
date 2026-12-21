import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/utils/notify', () => ({ notify: { warning: vi.fn() } }))

import {
  librarySourceUrls,
  listLibraryFiles,
  loadModuleLibrary,
  readModuleLibrary,
} from '../../../../src/services/library/moduleLibrary'
import { notify } from '../../../../src/utils/notify'

const REPO = 'tests/resources/library_repo/'
const SHA = 'a'.repeat(40)
const CDN = `https://cdn.jsdelivr.net/gh/physiomelinks/physiome-modules@${SHA}/`

/** A fetch that serves the test library repository from the CDN at any ref, and `extra` responses by URL. */
function repoFetch(extra = {}) {
  return vi.fn(async (url) => {
    if (Object.hasOwn(extra, url)) return extra[url]
    if (url.includes('api.github.com') && url.includes('/commits/')) return new Response(SHA)
    const path = url.match(/^https:\/\/cdn\.jsdelivr\.net\/gh\/physiomelinks\/physiome-modules@[^/]+\/(.+)$/)?.[1]
    if (!path) return new Response('', { status: 404 })
    try {
      return new Response(readFileSync(REPO + path, 'utf8'))
    } catch {
      return new Response('', { status: 404 })
    }
  })
}

describe('librarySourceUrls', () => {
  it('reads a GitHub repository, as owner/repo or its address, through the CDN at the ref', () => {
    for (const source of ['physiomelinks/physiome-modules', 'https://github.com/physiomelinks/physiome-modules.git']) {
      const urls = librarySourceUrls(source, 'v1.0')
      expect(urls.fileUrl('manifests/index.json')).toBe(
        'https://cdn.jsdelivr.net/gh/physiomelinks/physiome-modules@v1.0/manifests/index.json'
      )
      expect(urls.github).toEqual({ owner: 'physiomelinks', repo: 'physiome-modules', ref: 'v1.0' })
    }
    expect(librarySourceUrls('owner/repo', '').label).toBe('owner/repo@main')
  })

  it("reads a PMR workspace's raw files at the ref, and any other address as it is", () => {
    const pmr = librarySourceUrls('https://models.physiomeproject.org/workspace/abc/', '')
    expect(pmr.fileUrl('a.cellml')).toBe('https://models.physiomeproject.org/workspace/abc/rawfile/HEAD/a.cellml')
    expect(librarySourceUrls('http://localhost:8000/lib', 'ignored').fileUrl('a.json')).toBe(
      'http://localhost:8000/lib/a.json'
    )
  })

  it('refuses a source that is none of these', () => {
    expect(() => librarySourceUrls('not a repo', 'main')).toThrow(/not a GitHub repository/)
  })

  it("says how to give a GitHub repository when the address is one of its pages, such as a branch's", () => {
    for (const source of ['https://github.com/owner/repo/tree/dev', 'https://github.com/owner']) {
      expect(() => librarySourceUrls(source, 'main')).toThrow(/owner\/repo.*Branch, tag or commit/)
    }
  })
})

describe('listLibraryFiles', () => {
  it("lists a GitHub repository's module, config and units files when no manifest is set", async () => {
    const tree = {
      tree: [
        { type: 'blob', path: 'modules/a/versions/v1/a_v1_modules.cellml' },
        { type: 'blob', path: 'modules/a/versions/v1/a_v1_modules_config.json' },
        { type: 'blob', path: 'modules/a/versions/v1/a_v1_units.cellml' },
        { type: 'blob', path: 'modules/a/versions/v1/a_v1_verification_config.json' },
        { type: 'tree', path: 'modules/x_modules.cellml' },
      ],
    }
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(tree)))
    const listing = await listLibraryFiles(librarySourceUrls('o/r', SHA), '', fetchImpl)
    expect(fetchImpl.mock.calls[0][0]).toBe(`https://api.github.com/repos/o/r/git/trees/${SHA}?recursive=1`)
    expect(listing).toEqual({
      modules: [{ file: 'a_v1_modules.cellml', path: 'modules/a/versions/v1/a_v1_modules.cellml' }],
      configs: [{ file: 'a_v1_modules_config.json', path: 'modules/a/versions/v1/a_v1_modules_config.json' }],
      units: [{ file: 'a_v1_units.cellml', path: 'modules/a/versions/v1/a_v1_units.cellml' }],
    })
  })

  it('needs a manifest for a source other than GitHub', async () => {
    await expect(listLibraryFiles(librarySourceUrls('http://localhost/lib'), '', vi.fn())).rejects.toThrow(/manifest/)
  })
})

describe('readModuleLibrary', () => {
  const settings = { source: 'physiomelinks/physiome-modules', ref: 'main', manifest: 'manifests/index.json' }

  it("reads every file the manifest lists, at the branch's latest commit", async () => {
    const fetchImpl = repoFetch()
    const library = await readModuleLibrary(settings, fetchImpl)

    expect(library.label).toBe('physiomelinks/physiome-modules@main')
    expect(library.modules.map((module) => module.file)).toEqual([
      'BG_modules.cellml',
      'heart_modules.cellml',
      'microvasculature_network_modules.cellml',
      'vessel_properties_modules.cellml',
    ])
    expect(library.modules[1].text).toContain('<component name="heart_Ca_input">')
    expect(library.configs.map((config) => config.file)).toContain('heart.json')
    expect(library.configs.every((config) => Array.isArray(config.configs))).toBe(true)
    expect(library.failed).toEqual([])
    expect(fetchImpl.mock.calls.filter(([url]) => url.startsWith(CDN))).toHaveLength(9)
  })

  it('fetches at the branch itself when GitHub cannot say which commit it is at', async () => {
    const commits = 'https://api.github.com/repos/physiomelinks/physiome-modules/commits/main'
    const fetchImpl = repoFetch({ [commits]: new Response('rate limited', { status: 403 }) })
    await readModuleLibrary(settings, fetchImpl)
    expect(fetchImpl.mock.calls.map(([url]) => url)).toContain(
      'https://cdn.jsdelivr.net/gh/physiomelinks/physiome-modules@main/manifests/index.json'
    )
  })

  it("lists the files it couldn't read, or whose config isn't a list, and keeps the rest", async () => {
    const fetchImpl = repoFetch({
      [`${CDN}modules/heart_modules.cellml`]: new Response('', { status: 500 }),
      [`${CDN}modules/BG.json`]: new Response('{"not": "a list"}'),
    })
    const library = await readModuleLibrary(settings, fetchImpl)
    expect(library.failed.sort()).toEqual(['modules/BG.json', 'modules/heart_modules.cellml'])
    expect(library.modules).toHaveLength(3)
    expect(library.configs).toHaveLength(3)
  })

  it("fails when the manifest can't be read", async () => {
    const fetchImpl = repoFetch({ [`${CDN}manifests/index.json`]: new Response('', { status: 404 }) })
    await expect(readModuleLibrary(settings, fetchImpl)).rejects.toThrow(/404/)
  })
})

describe('loadModuleLibrary', () => {
  const settings = { source: 'physiomelinks/physiome-modules', ref: 'main', manifest: 'manifests/index.json' }
  const loaders = (fetchImpl, ok = () => true) => ({
    loadCellMLData: vi.fn(async (text, file) => ({ ok: ok(file) })),
    libraryStore: { addConfigFile: vi.fn() },
    fetchImpl,
  })

  it('adds every module file and config, without displacing loaded units, and says nothing', async () => {
    notify.warning.mockClear()
    const options = loaders(repoFetch())
    await loadModuleLibrary(settings, options)
    expect(options.loadCellMLData.mock.calls.map(([, file, opts]) => [file, opts])).toContainEqual([
      'heart_modules.cellml',
      { notify: false, replaceUnits: false },
    ])
    expect(options.loadCellMLData).toHaveBeenCalledTimes(4)
    expect(options.libraryStore.addConfigFile).toHaveBeenCalledWith('heart.json', expect.any(Array))
    expect(notify.warning).not.toHaveBeenCalled()
  })

  it("warns, and loads nothing, when the library can't be reached", async () => {
    notify.warning.mockClear()
    const options = loaders(repoFetch({ [`${CDN}manifests/index.json`]: new Response('', { status: 404 }) }))
    await loadModuleLibrary(settings, options)
    expect(options.loadCellMLData).not.toHaveBeenCalled()
    expect(notify.warning.mock.calls[0][0].message).toMatch(
      /^Couldn't load the module library physiomelinks\/physiome-modules \(.*404.*\)\. .*Settings > Module library\.$/
    )
  })

  it("counts the module files loaded, and the files that couldn't be fetched or loaded", async () => {
    notify.warning.mockClear()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const options = loaders(
      repoFetch({ [`${CDN}modules/heart_modules.cellml`]: new Response('', { status: 500 }) }),
      (file) => file !== 'BG_modules.cellml'
    )
    await loadModuleLibrary(settings, options)
    expect(notify.warning).toHaveBeenCalledWith({
      title: 'Module library',
      message: "Loaded 2 module files from physiomelinks/physiome-modules@main; 2 files couldn't be read.",
    })
    expect(warn).toHaveBeenCalledWith('Module library files not read:', [
      'modules/heart_modules.cellml',
      'BG_modules.cellml',
    ])
    warn.mockRestore()
  })
})
