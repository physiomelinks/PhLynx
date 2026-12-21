import { readJson, writeJson } from '../../utils/storage'

/**
 * Reads the module registry's catalogue: every module version of every registered repository, each at a fixed
 * commit, and the profiles that pick among them. See https://github.com/physiomelinks/module-registry.
 */

export const DEFAULT_CATALOGUE_URL = 'https://physiomelinks.github.io/module-registry/catalogue.json'
export const DEFAULT_CATALOGUE_PROFILE = 'default'
export const CATALOGUE_CACHE_KEY = 'phlynx-module-catalogue'

const FETCH_TIMEOUT_MS = 30000
const COMMIT = /^[0-9a-f]{40}$/
const isText = (value) => typeof value === 'string' && value.length > 0

/**
 * Checks the parts of a catalogue PhLynx uses.
 *
 * @param {*} catalogue - A parsed catalogue.json.
 * @returns {Object} The catalogue.
 * @throws {Error} Naming the first part that isn't as schemaVersion 1 has it.
 */
export function checkCatalogue(catalogue) {
  if (catalogue?.schemaVersion !== 1) {
    throw new Error(`it is schema version ${catalogue?.schemaVersion ?? 'unknown'}, and PhLynx reads version 1`)
  }
  const { repositories, modules, profiles } = catalogue
  if (![repositories, modules, profiles].every(Array.isArray)) throw new Error('it lacks repositories, modules or profiles')
  for (const repository of repositories) {
    if (!isText(repository?.id) || !isText(repository.github) || !COMMIT.test(repository.commit ?? '')) {
      throw new Error(`repository ${repository?.id ?? '?'} has no id, github or commit`)
    }
  }
  for (const module of modules) {
    const fields = ['id', 'repository', 'category', 'module_type', 'version', 'format']
    if (!fields.every((field) => isText(module?.[field])) || !COMMIT.test(module.commit ?? '') || !isText(module.files?.config)) {
      throw new Error(`module ${module?.id ?? '?'} has no ${fields.join(', ')}, commit or files.config`)
    }
  }
  for (const profile of profiles) {
    if (!isText(profile?.id) || !Array.isArray(profile.modules)) throw new Error(`profile ${profile?.id ?? '?'} has no modules`)
  }
  return catalogue
}

/**
 * Reads the catalogue, keeping the last good copy in this browser for when it can't be reached.
 *
 * @param {string} url
 * @param {Object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => Date} [options.now]
 * @returns {Promise<{ catalogue: Object, cachedAt: string|null }>} `cachedAt` is when the copy used was read, for a
 *   cached copy; null for a fresh one.
 * @throws {Error} When it can't be read or checked and no copy of it is kept.
 */
export async function readCatalogue(url, { fetchImpl = fetch, now = () => new Date() } = {}) {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`it answered ${response.status}`)
    const catalogue = checkCatalogue(await response.json())
    writeJson(CATALOGUE_CACHE_KEY, { url, savedAt: now().toISOString(), catalogue })
    return { catalogue, cachedAt: null }
  } catch (error) {
    const cached = readJson(CATALOGUE_CACHE_KEY)
    if (cached?.url === url) {
      try {
        return { catalogue: checkCatalogue(cached.catalogue), cachedAt: cached.savedAt ?? null }
      } catch {
        // A copy PhLynx can no longer read is no copy.
      }
    }
    throw error
  }
}

/**
 * The modules a profile lists that PhLynx can load: those of CellML, each with its repository. An unknown profile
 * gives the default one's.
 *
 * @param {Object} catalogue - A checked catalogue.
 * @param {string} [profileId]
 * @returns {{ profile: string, modules: Object[] }} The profile used, and its modules in catalogue order, each with
 *   `github` (the repository's `owner/repo`).
 */
export function profileModules(catalogue, profileId = DEFAULT_CATALOGUE_PROFILE) {
  const profile =
    catalogue.profiles.find(({ id }) => id === profileId) ??
    catalogue.profiles.find(({ id }) => id === DEFAULT_CATALOGUE_PROFILE)
  const ids = new Set(profile?.modules ?? [])
  const github = new Map(catalogue.repositories.map((repository) => [repository.id, repository.github]))
  const modules = catalogue.modules
    .filter((module) => ids.has(module.id) && module.format === 'cellml' && github.has(module.repository))
    .map((module) => ({ ...module, github: github.get(module.repository) }))
  return { profile: profile?.id ?? null, modules }
}

/**
 * Where a repository's file is served at a commit. jsDelivr keeps a commit's files unchanged.
 *
 * @param {string} github - `owner/repo`.
 * @param {string} commit
 * @param {string} path - In the repository.
 * @returns {string}
 */
export function repositoryFileUrl(github, commit, path) {
  return `https://cdn.jsdelivr.net/gh/${github}@${commit}/${path}`
}

/**
 * Fetches a module version's files at its commit: its config, its CellML and its units.
 *
 * @param {{ github: string, commit: string, files: { config: string, cellml?: string, units?: string } }} module
 * @param {(url: string) => Promise<string>} fetchText - Each file's text, by URL; files shared by several versions
 *   are asked for once each when it caches.
 * @returns {Promise<{ configs: { file: string, configs: Object[] }, cellml: { url: string, file: string, text: string }|null,
 *   units: { url: string, file: string, text: string }|null }>}
 * @throws {Error} When a file can't be fetched, or the config isn't a JSON array.
 */
export async function fetchModuleFiles({ github, commit, files }, fetchText) {
  const read = async (path) => {
    if (!path) return null
    const url = repositoryFileUrl(github, commit, path)
    return { url, file: path.split('/').pop(), text: await fetchText(url) }
  }
  const [config, cellml, units] = await Promise.all([read(files.config), read(files.cellml), read(files.units)])
  const configs = JSON.parse(config.text)
  if (!Array.isArray(configs)) throw new Error(`${files.config} is not a list of configs`)
  return { configs: { file: config.file, configs }, cellml, units }
}

/**
 * A fetch of text that asks for each URL once, keeping what it got.
 *
 * @param {typeof fetch} [fetchImpl]
 * @returns {(url: string) => Promise<string>} Rejects when the URL can't be fetched; a failed URL is asked for again
 *   next time.
 */
export function cachedTextFetch(fetchImpl = fetch) {
  const texts = new Map()
  return (url) => {
    if (!texts.has(url)) {
      const text = fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }).then((response) => {
        if (!response.ok) throw new Error(`${url} answered ${response.status}`)
        return response.text()
      })
      text.catch(() => texts.delete(url))
      texts.set(url, text)
    }
    return texts.get(url)
  }
}
