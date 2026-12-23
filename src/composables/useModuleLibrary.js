import { watch } from 'vue'

/** How long a library load may hold up workspace loads; it carries on loading after that. */
export const LIBRARY_DEADLINE_MS = 20000

/**
 * A thenable that settles once every library load tracked so far has finished, failed, or run past `deadlineMs`.
 * Awaiting it waits on the loads tracked by then, so it can be handed out once and awaited at any later time. It
 * stays pending until the first load is tracked.
 *
 * @param {Object} [options]
 * @param {number} [options.deadlineMs]
 * @returns {{ track: (load: Promise<unknown>) => Promise<unknown>, then: Promise<void>['then'] }}
 */
export function createLibraryGate({ deadlineMs = LIBRARY_DEADLINE_MS } = {}) {
  let start
  let settled = new Promise((resolve) => (start = resolve))
  return {
    /** Adds a load to wait on, and returns it. */
    track(load) {
      let timer
      const deadline = new Promise((resolve) => (timer = setTimeout(resolve, deadlineMs)))
      const bounded = Promise.race([load.catch(() => {}), deadline]).finally(() => clearTimeout(timer))
      settled = Promise.all([settled, bounded]).then(() => {})
      start?.()
      start = null
      return load
    },
    then(onSettled, onError) {
      return settled.then(onSettled, onError)
    },
  }
}

/**
 * Loads the module library the settings name: once at start, then again whenever they change, but not while
 * `held()` is true, so a Settings section edited field by field loads once, when the dialog closes. Every load is
 * tracked by `ready`, which workspace, OMEX and link loads wait on, so they land in the order they were asked for.
 *
 * @param {Object} options
 * @param {() => Object} options.settings - The library settings, read reactively.
 * @param {(settings: Object) => Promise<void>} options.load - Loads a library.
 * @param {() => boolean} [options.held] - Whether loads wait, read reactively.
 * @param {ReturnType<typeof createLibraryGate>} [options.ready]
 * @returns {{ ready: ReturnType<typeof createLibraryGate>, start: (before: () => Promise<unknown>) => Promise<void> }}
 *   `start` runs `before` (the built-in library), then loads the library the settings name.
 */
export function useModuleLibrary({ settings, load, held = () => false, ready = createLibraryGate() }) {
  let loadedKey = null
  const loadCurrent = () => {
    const current = settings()
    loadedKey = JSON.stringify(current)
    return ready.track(load(current).catch((error) => console.error('Failed to load the module library:', error)))
  }

  watch([() => JSON.stringify(settings()), held], ([key, isHeld]) => {
    if (loadedKey !== null && !isHeld && key !== loadedKey) void loadCurrent()
  })

  const start = (before) =>
    ready.track(
      before()
        .catch((error) => console.error('Failed to load the built-in library:', error))
        .then(loadCurrent)
    )
  return { ready, start }
}
