import { defineStore } from 'pinia'
import { computed, markRaw, reactive, shallowRef } from 'vue'

import {
  cachedTextFetch,
  fetchModuleFiles,
  profileModules,
  readCatalogue,
  repositoryFileUrl,
} from '../services/library/catalogue'
import { moduleRefOf } from '../utils/namespaces'
import { notify } from '../utils/notify'
import { plural } from '../utils/text'

/**
 * The module catalogue's modules that Available Modules lists, and their loading: a version's config, CellML and units
 * are fetched, at the version's commit, only when something needs them (its group is opened, an import names it, a
 * workspace pins it). The library store holds what is loaded; this store remembers where each came from, so a saved
 * workspace can pin it.
 */
export const useModuleCatalogueStore = defineStore('moduleCatalogue', () => {
  /** The profile's modules, each a catalogue module with its repository's `github`. */
  const modules = shallowRef([])
  /** The profile shown, the catalogue's address, and when the copy used was kept (null for a fresh one). */
  const source = shallowRef(null)
  /** moduleRef -> { id, github, commit, files } of each module loaded from the catalogue or a workspace's pins. */
  const loadedFrom = reactive(new Map())
  /** Ids of modules being fetched. */
  const loading = reactive(new Set())

  let library = null
  let loadCellMLData = null
  let fetchText = cachedTextFetch()
  const inFlight = new Map()
  /** URL -> the load of a CellML file into the library, so a file several versions share is loaded once. */
  const loadedFiles = new Map()

  const byRef = computed(() => new Map(modules.value.map((module) => [refOf(module), module])))

  /**
   * Gives the store what it loads modules into.
   *
   * @param {Object} options
   * @param {Object} options.libraryStore
   * @param {(content: string, name: string, options: Object) => Promise<{ok: boolean}>} options.loadCellMLData
   * @param {typeof fetch} [options.fetchImpl]
   */
  function connect({ libraryStore, loadCellMLData: load, fetchImpl }) {
    library = libraryStore
    loadCellMLData = load
    if (fetchImpl) fetchText = cachedTextFetch(fetchImpl)
  }

  /**
   * Shows a profile's modules.
   *
   * @param {Object[]} profileModules - From profileModules().
   * @param {{ profile: string|null, url: string, cachedAt: string|null }} from
   */
  function setCatalogue(profileModules, from) {
    modules.value = markRaw(profileModules)
    source.value = from
  }

  /** Forgets the catalogue, as when it can't be read. */
  function clearCatalogue() {
    modules.value = []
    source.value = null
  }

  /**
   * Reads the catalogue and shows a profile's modules, fetching none of them, and loads each repository's templates.
   * Says when it shows a kept copy, or can't be read at all.
   *
   * @param {{ url: string, profile?: string }} settings
   * @param {Object} [options]
   * @param {typeof fetch} [options.fetchImpl]
   * @returns {Promise<boolean>} Whether a catalogue, fresh or kept, is shown.
   */
  async function load({ url, profile }, { fetchImpl = fetch } = {}) {
    let read
    try {
      read = await readCatalogue(url, { fetchImpl })
    } catch (error) {
      clearCatalogue()
      notify.warning({
        title: 'Module library',
        message:
          `Couldn't read the module catalogue ${url} (${error.message.replace(/\.$/, '')}), and no copy of it is ` +
          'kept in this browser. Available Modules shows the physiome-modules library instead.',
        duration: 8000,
      })
      return false
    }
    const listed = profileModules(read.catalogue, profile)
    setCatalogue(listed.modules, { profile: listed.profile, url, cachedAt: read.cachedAt })
    if (read.cachedAt) {
      notify.warning({
        title: 'Module library',
        message:
          "The module catalogue couldn't be reached, so Available Modules lists the copy kept in this browser on " +
          `${new Date(read.cachedAt).toLocaleString()}.`,
        duration: 8000,
      })
    }
    await loadTemplates(read.catalogue.repositories)
    return true
  }

  /** Loads each repository's templates at its commit; one that fails is logged. */
  async function loadTemplates(repositories) {
    if (!library) return
    const templates = repositories.flatMap(({ github, commit, templates: paths }) =>
      (Array.isArray(paths) ? paths : []).map((path) => ({ url: repositoryFileUrl(github, commit, path), path }))
    )
    await Promise.all(
      templates.map(async ({ url, path }) => {
        try {
          const result = await loadCellMLData(await fetchText(url), path.split('/').pop(), {
            notify: false,
            replaceUnits: false,
          })
          if (!result?.ok) throw new Error('not CellML PhLynx can read')
        } catch (error) {
          console.warn(`Module template ${url} not loaded:`, error)
        }
      })
    )
  }

  /** Whether a module's math and config are in the library. */
  function isLoaded(module) {
    const stored = library?.availableModules.get(refOf(module))
    return Boolean(stored && !stored.isStub)
  }

  /**
   * Loads one module's files into the library: units, then CellML, then config.
   *
   * @param {Object} module - A catalogue module, or a pin.
   * @returns {Promise<boolean>} Whether it loaded.
   */
  async function loadOne(module) {
    const { configs, cellml, units } = await fetchModuleFiles(module, fetchText)
    for (const file of [units, cellml]) if (file) await loadFileOnce(file)
    library.addConfigFile(configs.file, configs.configs)
    // Every module the config file gives that the catalogue lists from the same file came from this commit.
    const given = new Set(configs.configs.map((config) => moduleRefOf(config.module_type, config.module_subtype)))
    for (const ref of given) {
      const listed = byRef.value.get(ref)
      if (listed?.files.config === module.files.config) loadedFrom.set(ref, provenance({ ...listed, commit: module.commit }))
    }
    loadedFrom.set(refOf(module), provenance(module))
    return true
  }

  /** Loads a CellML file into the library, unless it has been already. */
  function loadFileOnce({ url, file, text }) {
    if (!loadedFiles.has(url)) {
      const load = loadCellMLData(text, file, { notify: false, replaceUnits: false }).then((result) => {
        if (!result?.ok) throw new Error(`${file} could not be read`)
      })
      load.catch(() => loadedFiles.delete(url))
      loadedFiles.set(url, load)
    }
    return loadedFiles.get(url)
  }

  /**
   * Loads the modules not yet in the library, each once however often it is asked for, and tells the user about any
   * that can't be fetched.
   *
   * @param {Object[]} wanted - Catalogue modules or pins.
   * @returns {Promise<void>}
   */
  async function loadModules(wanted) {
    if (!library) return
    const loads = wanted
      .filter((module) => !isLoaded(module))
      .map((module) => {
        if (!inFlight.has(module.id)) {
          loading.add(module.id)
          const load = loadOne(module)
            .catch((error) => {
              console.warn(`Module ${module.id} not loaded:`, error)
              return false
            })
            .finally(() => {
              loading.delete(module.id)
              inFlight.delete(module.id)
            })
          inFlight.set(module.id, load)
        }
        return inFlight.get(module.id).then((ok) => ok || module.id)
      })
    const failed = (await Promise.all(loads)).filter((result) => result !== true)
    if (failed.length) {
      notify.warning({
        title: 'Module library',
        message: `${failed.length} modules couldn't be fetched: ${failed.join(', ')}. Opening their group again retries.`,
      })
    }
  }

  /**
   * Loads every version of the module types that rows of an instance array, or any import, name.
   *
   * @param {Iterable<{ module_type?: string, module_subtype?: string }>} rows - A row without a subtype asks for
   *   every version of its type.
   * @returns {Promise<void>}
   */
  function loadModulesFor(rows) {
    const wanted = new Set()
    for (const { module_type: type, module_subtype: subtype } of rows) {
      for (const module of modules.value) {
        if (module.module_type === type && (!subtype || module.version === subtype)) wanted.add(module)
      }
    }
    return loadModules([...wanted])
  }

  /**
   * The pins of the catalogue modules among `moduleRefs`: what a saved workspace records to load them again at the
   * same commit.
   *
   * @param {Iterable<string>} moduleRefs - The modules a workspace uses.
   * @returns {Array<{ moduleRef: string, id: string, github: string, commit: string, files: Object }>}
   */
  function pinsFor(moduleRefs) {
    return [...new Set(moduleRefs)]
      .filter((moduleRef) => loadedFrom.has(moduleRef))
      .sort()
      .map((moduleRef) => ({ moduleRef, ...loadedFrom.get(moduleRef) }))
  }

  /**
   * Puts back a loaded workspace's pins, in place of what the library held before: a pinned module missing from its
   * library is fetched at its pinned commit, whatever the catalogue now lists. Says once if the catalogue lists newer
   * commits.
   *
   * @param {*} pins - The workspace's `modulePins`; anything not a pin is skipped.
   * @returns {Promise<void>}
   */
  async function restorePins(pins) {
    const valid = (Array.isArray(pins) ? pins : []).filter(isPin)
    loadedFrom.clear()
    // The workspace's library has replaced the one the files were loaded into.
    loadedFiles.clear()
    for (const pin of valid) loadedFrom.set(pin.moduleRef, provenance(pin))
    await loadModules(valid.map(pinModule))

    const newer = valid.filter((pin) => {
      const listed = modules.value.find((module) => module.id === pin.id)
      return listed && listed.commit !== pin.commit
    })
    if (newer.length) {
      notify.info({
        title: 'Module library',
        message:
          `This workspace uses ${plural(newer.length, 'module')} at the commits it was saved with; the module catalogue now ` +
          `lists newer commits of ${newer.map((pin) => pin.id).join(', ')}. They load as saved.`,
        duration: 10000,
      })
    }
  }

  return {
    modules,
    source,
    loadedFrom,
    loading,
    byRef,
    connect,
    load,
    setCatalogue,
    clearCatalogue,
    isLoaded,
    loadModules,
    loadModulesFor,
    pinsFor,
    restorePins,
  }
})

/** A catalogue module's library ref: its type and version, with no namespace. */
function refOf(module) {
  return module.moduleRef ?? moduleRefOf(module.module_type, module.version)
}

function isPin(pin) {
  const text = (value) => typeof value === 'string' && value.length > 0
  return (
    text(pin?.moduleRef) &&
    text(pin.id) &&
    text(pin.github) &&
    /^[0-9a-f]{40}$/.test(pin.commit ?? '') &&
    text(pin.files?.config)
  )
}

/** Where a module was loaded from, as a pin records it. */
function provenance({ id, github, commit, files }) {
  return { id, github, commit, files }
}

/** A pin as a module to load. */
function pinModule({ moduleRef, id, github, commit, files }) {
  return { moduleRef, id, github, commit, files }
}
