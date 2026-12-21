import { notify } from '../../utils/notify'

/**
 * Reads a module library from a repository: its modules' CellML, their units and their module configs, as a
 * physiome-modules manifest lists them, or, for a GitHub repository with no manifest set, as its file names show.
 */

export const DEFAULT_LIBRARY_SOURCE = 'physiomelinks/physiome-modules'
export const DEFAULT_LIBRARY_REF = 'main'
export const DEFAULT_LIBRARY_MANIFEST = 'manifests/index.json'

const FETCH_TIMEOUT_MS = 30000
const CONCURRENT_FETCHES = 64
const GITHUB_REPO = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
const PMR_WORKSPACE = /^https?:\/\/models\.physiomeproject\.org\/(?:workspace|w)\/[^?#]+$/
const FILE_KINDS = [
  ['modules', /_modules\.cellml$/],
  ['configs', /_modules_config\.json$/],
  ['units', /_units\.cellml$/],
]

/**
 * Where a library source's files are served from.
 *
 * @param {string} source - A GitHub repository (`owner/repo` or its github.com URL), a PMR workspace URL, or any
 *   other URL that serves the repository's files (with CORS), such as a local server.
 * @param {string} [ref] - A branch, tag or commit; for a GitHub repository or PMR workspace only.
 * @returns {{ label: string, fileUrl: (path: string) => string, github?: { owner: string, repo: string, ref: string } }}
 * @throws {Error} When `source` is none of these, or is a github.com address of something other than a repository
 *   (such as a branch's page).
 */
export function librarySourceUrls(source, ref) {
  const trimmed = (source ?? '').trim()
  const github = trimmed.match(GITHUB_REPO)
  if (github) {
    const [, owner, repo] = github
    const at = ref?.trim() || DEFAULT_LIBRARY_REF
    const base = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${at}/`
    return { label: `${owner}/${repo}@${at}`, fileUrl: (path) => base + path, github: { owner, repo, ref: at } }
  }
  if (/^https?:\/\/(?:www\.)?github\.com\//.test(trimmed)) {
    throw new Error(
      `"${trimmed}" is not a GitHub repository address: give it as owner/repo or https://github.com/owner/repo, ` +
        'and its branch under "Branch, tag or commit".'
    )
  }
  if (PMR_WORKSPACE.test(trimmed)) {
    const at = ref?.trim() || 'HEAD'
    const base = `${trimmed.replace(/\/+$/, '')}/rawfile/${at}/`
    return { label: `${trimmed}@${at}`, fileUrl: (path) => base + path }
  }
  if (/^https?:\/\//.test(trimmed)) {
    const base = trimmed.endsWith('/') ? trimmed : `${trimmed}/`
    return { label: trimmed, fileUrl: (path) => base + path }
  }
  throw new Error(`"${trimmed}" is not a GitHub repository (owner/repo), a PMR workspace or a URL.`)
}

/**
 * Fetches a URL, giving up after FETCH_TIMEOUT_MS.
 *
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 * @throws {Error} When it can't be reached or answers with an error.
 */
async function fetchOk(url, fetchImpl, init = {}) {
  const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response
}

/**
 * The library's files, by kind.
 *
 * @param {ReturnType<typeof librarySourceUrls>} urls
 * @param {string} manifestPath - The manifest's path in the repository; empty to list a GitHub repository's files.
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ modules: {file: string, path: string}[], configs: {file: string, path: string}[],
 *   units: {file: string, path: string}[] }>}
 * @throws {Error} When the manifest or listing can't be read.
 */
export async function listLibraryFiles(urls, manifestPath, fetchImpl = fetch) {
  const listing = { modules: [], configs: [], units: [] }
  const add = (kind, path, file = path.split('/').pop()) => listing[kind].push({ file, path })

  if (manifestPath?.trim()) {
    const manifest = await (await fetchOk(urls.fileUrl(manifestPath.trim()), fetchImpl)).json()
    for (const kind of Object.keys(listing)) {
      for (const entry of manifest?.collections?.[kind] ?? []) if (entry?.path) add(kind, entry.path, entry.file)
    }
    return listing
  }

  if (!urls.github) throw new Error('Only a GitHub repository can be read without a manifest.')
  const { owner, repo, ref } = urls.github
  const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`
  const tree = await (await fetchOk(treeUrl, fetchImpl)).json()
  for (const { path, type } of tree.tree ?? []) {
    const kind = type === 'blob' && FILE_KINDS.find(([, pattern]) => pattern.test(path))?.[0]
    if (kind) add(kind, path)
  }
  return listing
}

/**
 * Runs `task` on each item, at most CONCURRENT_FETCHES at once.
 *
 * @template T, R
 * @param {T[]} items
 * @param {(item: T) => Promise<R>} task
 * @returns {Promise<R[]>} In the items' order.
 */
async function mapConcurrently(items, task) {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENT_FETCHES, items.length) }, worker))
  return results
}

/**
 * The commit a GitHub ref names, so files are fetched at that commit: the CDN keeps a branch's files for days, but a
 * commit's never change.
 *
 * @param {{ owner: string, repo: string, ref: string }} github
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<string>} The commit's SHA, or the ref itself when GitHub can't be asked (e.g. its rate limit).
 */
async function resolveGithubRef({ owner, repo, ref }, fetchImpl) {
  if (/^[0-9a-f]{40}$/.test(ref)) return ref
  try {
    const url = `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`
    const response = await fetchOk(url, fetchImpl, { headers: { Accept: 'application/vnd.github.sha' } })
    const sha = (await response.text()).trim()
    return /^[0-9a-f]{40}$/.test(sha) ? sha : ref
  } catch {
    return ref
  }
}

/**
 * Reads a module library: lists its files, then fetches them.
 *
 * @param {{ source: string, ref?: string, manifest?: string }} settings
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ label: string, units: {file: string, text: string}[], modules: {file: string, text: string}[],
 *   configs: {file: string, configs: Object[]}[], failed: string[] }>} Each kind's files that were read, and the
 *   paths of those that weren't.
 * @throws {Error} When the source is not recognised or its files can't be listed.
 */
export async function readModuleLibrary({ source, ref, manifest }, fetchImpl = fetch) {
  let urls = librarySourceUrls(source, ref)
  if (urls.github) {
    const commit = await resolveGithubRef(urls.github, fetchImpl)
    urls = { ...librarySourceUrls(source, commit), label: urls.label }
  }
  const listing = await listLibraryFiles(urls, manifest, fetchImpl)
  const library = { label: urls.label, units: [], modules: [], configs: [], failed: [] }

  const entries = Object.entries(listing).flatMap(([kind, files]) => files.map((entry) => ({ kind, ...entry })))
  const texts = await mapConcurrently(entries, ({ path }) =>
    fetchOk(urls.fileUrl(path), fetchImpl)
      .then((response) => response.text())
      .catch(() => null)
  )
  entries.forEach(({ kind, file, path }, index) => {
    const text = texts[index]
    if (text === null) return library.failed.push(path)
    if (kind !== 'configs') return library[kind].push({ file, text })
    try {
      const configs = JSON.parse(text)
      if (!Array.isArray(configs)) throw new Error('not an array')
      library.configs.push({ file, configs })
    } catch {
      library.failed.push(path)
    }
  })
  return library
}

/**
 * Adds the module library the settings name to Available Modules: its units, then its modules, then their configs.
 * Tells the user when it can't be reached or some of its files can't be read.
 *
 * @param {{ source: string, ref: string, manifest: string }} settings
 * @param {Object} options
 * @param {(content: string, name: string, options: Object) => Promise<{ok: boolean}>} options.loadCellMLData - Loads
 *   a CellML file into the library (see useLibraryLoaders in WorkspaceView).
 * @param {Object} options.libraryStore - Takes the module configs.
 * @param {typeof fetch} [options.fetchImpl]
 * @returns {Promise<void>}
 */
export async function loadModuleLibrary(settings, { loadCellMLData, libraryStore, fetchImpl = fetch }) {
  let library
  try {
    library = await readModuleLibrary(settings, fetchImpl)
  } catch (error) {
    notify.warning({
      title: 'Module library',
      message:
        `Couldn't load the module library ${settings.source} (${error.message.replace(/\.$/, '')}). ` +
        "Available Modules shows only PhLynx's own modules; check Settings > Module library.",
    })
    return
  }

  const failed = [...library.failed]
  const loaded = { units: 0, modules: 0 }
  for (const kind of ['units', 'modules']) {
    const results = await Promise.all(
      library[kind].map(({ file, text }) => loadCellMLData(text, file, { notify: false, replaceUnits: false }))
    )
    library[kind].forEach(({ file }, index) => (results[index]?.ok ? loaded[kind]++ : failed.push(file)))
  }
  for (const { file, configs } of library.configs) libraryStore.addConfigFile(file, configs)

  if (failed.length) {
    notify.warning({
      title: 'Module library',
      message: `Loaded ${loaded.modules} module files from ${library.label}; ${failed.length} files couldn't be read.`,
    })
    console.warn('Module library files not read:', failed)
  }
}
