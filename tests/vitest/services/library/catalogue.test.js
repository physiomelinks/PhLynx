import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CATALOGUE_CACHE_KEY,
  cachedTextFetch,
  checkCatalogue,
  fetchModuleFiles,
  profileModules,
  readCatalogue,
  repositoryFileUrl,
} from '../../../../src/services/library/catalogue'

const URL = 'https://example.org/catalogue.json'
const FIXTURE = 'tests/resources/library_repo/catalogue.json'
const fixture = () => JSON.parse(readFileSync(FIXTURE, 'utf8'))
const answer = (body, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }))

beforeEach(() => window.localStorage.clear())

describe('checkCatalogue', () => {
  it('takes a schema version 1 catalogue', () => {
    const catalogue = fixture()
    expect(checkCatalogue(catalogue)).toBe(catalogue)
  })

  it('refuses another schema version, naming it', () => {
    expect(() => checkCatalogue({ ...fixture(), schemaVersion: 2 })).toThrow('schema version 2')
  })

  it('refuses a module without a commit or config', () => {
    const catalogue = fixture()
    catalogue.modules[0].commit = 'main'
    expect(() => checkCatalogue(catalogue)).toThrow(catalogue.modules[0].id)
    delete catalogue.modules[0].files.config
    catalogue.modules[0].commit = 'c'.repeat(40)
    expect(() => checkCatalogue(catalogue)).toThrow('files.config')
  })
})

describe('readCatalogue', () => {
  it('reads a fresh copy and keeps it', async () => {
    const read = await readCatalogue(URL, { fetchImpl: answer(fixture()), now: () => new Date('2026-12-21T01:02:03Z') })
    expect(read.cachedAt).toBeNull()
    expect(read.catalogue.modules).toHaveLength(154)
    const kept = JSON.parse(window.localStorage.getItem(CATALOGUE_CACHE_KEY))
    expect([kept.url, kept.savedAt]).toEqual([URL, '2026-12-21T01:02:03.000Z'])
  })

  it('uses the kept copy, saying when it was kept, when the catalogue cannot be fetched', async () => {
    await readCatalogue(URL, { fetchImpl: answer(fixture()), now: () => new Date('2026-12-21T01:02:03Z') })
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const read = await readCatalogue(URL, { fetchImpl: offline })
    expect(read.cachedAt).toBe('2026-12-21T01:02:03.000Z')
    expect(read.catalogue.modules).toHaveLength(154)
  })

  it('uses the kept copy when the answer is a schema it cannot read, and keeps the good one', async () => {
    await readCatalogue(URL, { fetchImpl: answer(fixture()) })
    const read = await readCatalogue(URL, { fetchImpl: answer({ ...fixture(), schemaVersion: 2 }) })
    expect(read.cachedAt).not.toBeNull()
    expect(JSON.parse(window.localStorage.getItem(CATALOGUE_CACHE_KEY)).catalogue.schemaVersion).toBe(1)
  })

  it('fails with no kept copy, or only one of another address', async () => {
    await expect(readCatalogue(URL, { fetchImpl: answer({}, 404) })).rejects.toThrow('answered 404')
    await readCatalogue('https://elsewhere.org/catalogue.json', { fetchImpl: answer(fixture()) })
    await expect(readCatalogue(URL, { fetchImpl: answer({}, 500) })).rejects.toThrow('answered 500')
  })
})

describe('profileModules', () => {
  it("gives a profile's CellML modules, each with its repository", () => {
    const catalogue = fixture()
    const { profile, modules } = profileModules(catalogue, 'vessels')
    expect(profile).toBe('vessels')
    expect(modules).toHaveLength(37)
    expect(modules.every(({ category, github }) => category.startsWith('vessels/') && github === 'physiomelinks/physiome-modules')).toBe(true)
  })

  it('gives the default profile for one the catalogue lacks', () => {
    const { profile, modules } = profileModules(fixture(), 'gone')
    expect([profile, modules.length]).toEqual(['default', 154])
  })

  it('leaves out modules PhLynx cannot load: supermodules and external APIs', () => {
    const catalogue = fixture()
    catalogue.modules[0].format = 'supermodule'
    catalogue.modules[1].format = 'external_api'
    expect(profileModules(catalogue).modules).toHaveLength(152)
  })
})

describe('fetchModuleFiles', () => {
  const SHA = 'c'.repeat(40)
  const module = {
    github: 'owner/repo',
    commit: SHA,
    files: { config: 'm/a_config.json', cellml: 'm/a_modules.cellml', units: 'm/a_units.cellml' },
  }

  it('fetches config, CellML and units at the commit', async () => {
    const texts = {
      [repositoryFileUrl('owner/repo', SHA, 'm/a_config.json')]: '[{"module_type": "a"}]',
      [`https://cdn.jsdelivr.net/gh/owner/repo@${SHA}/m/a_modules.cellml`]: '<model/>',
      [`https://cdn.jsdelivr.net/gh/owner/repo@${SHA}/m/a_units.cellml`]: '<units/>',
    }
    const files = await fetchModuleFiles(module, async (url) => texts[url])
    expect(files).toEqual({
      configs: { file: 'a_config.json', configs: [{ module_type: 'a' }] },
      cellml: { url: `https://cdn.jsdelivr.net/gh/owner/repo@${SHA}/m/a_modules.cellml`, file: 'a_modules.cellml', text: '<model/>' },
      units: { url: `https://cdn.jsdelivr.net/gh/owner/repo@${SHA}/m/a_units.cellml`, file: 'a_units.cellml', text: '<units/>' },
    })
  })

  it('refuses a config that is not a list', async () => {
    await expect(fetchModuleFiles({ ...module, files: { config: 'c.json' } }, async () => '{}')).rejects.toThrow('not a list')
  })
})

describe('cachedTextFetch', () => {
  it('asks for each address once, and again after a failure', async () => {
    let fail = true
    const fetchImpl = vi.fn(async () => (fail ? new Response('', { status: 503 }) : new Response('text')))
    const fetchText = cachedTextFetch(fetchImpl)
    await expect(fetchText('a')).rejects.toThrow('503')
    fail = false
    expect(await Promise.all([fetchText('a'), fetchText('a')])).toEqual(['text', 'text'])
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
