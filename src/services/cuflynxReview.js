/**
 * The CUFLynx server on this computer, which hands a model under review to an open PhLynx window.
 */

const PORTS = [8787, 8788, 8789, 8790, 8791]
/** How long the server holds a request open while no model is waiting, in seconds. */
const HOLD_SECONDS = 25
const HEALTH_TIMEOUT_MS = 5000
/** Names this window to the server, so another PhLynx window can't take a model this one is asking about. */
const WINDOW_ID = Math.random().toString(36).slice(2)

/** Hostnames of a page served from this computer. */
const LOCAL_PAGE = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/

/**
 * Whether the browser lets this page reach the computer it runs on. A page served from this computer needs no
 * permission, and the browser reports 'prompt' there for good.
 *
 * @returns {Promise<'granted'|'denied'|'prompt'|null>} Null in a browser that has no such permission.
 */
export async function localAccess() {
  if (LOCAL_PAGE.test(location.hostname)) return 'granted'
  try {
    return (await navigator.permissions.query({ name: 'loopback-network' })).state
  } catch {
    return null
  }
}

/**
 * Finds the CUFLynx server.
 *
 * @param {AbortSignal} signal
 * @param {boolean} mayPrompt - The browser may be asking the user for access, so an answer can take any time.
 * @returns {Promise<{base: string|null, isTooOld: boolean}>} The server's address, or null and whether the only
 *   CUFLynx found is too old to follow.
 */
export async function findServer(signal, mayPrompt) {
  let isTooOld = false
  for (const port of PORTS) {
    signal.throwIfAborted()
    const base = `http://127.0.0.1:${port}`
    try {
      const response = await fetch(`${base}/api/health`, {
        signal: mayPrompt ? signal : AbortSignal.any([signal, AbortSignal.timeout(HEALTH_TIMEOUT_MS)]),
      })
      const health = await response.json()
      if (health.app !== 'CUFLynx') continue
      if (health.review === 1) return { base, isTooOld: false }
      isTooOld = true
    } catch {
      // Nothing answers on this port, or not as CUFLynx does.
    }
  }
  signal.throwIfAborted()
  return { base: null, isTooOld }
}

/** Throws the server's reason when it refused a request. */
async function checked(response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  throw new Error(typeof body?.detail === 'string' ? body.detail : `CUFLynx answered ${response.status}.`)
}

/**
 * Waits for a model. A held request rather than a timer, which browsers slow down in a hidden tab.
 *
 * @param {string} base
 * @param {AbortSignal} signal
 * @returns {Promise<{id: string, title: string, filename: string}|null>} Null when none came while the server held on.
 */
export async function waitForModel(base, signal) {
  const response = await checked(await fetch(`${base}/api/review/phlynx?wait=${HOLD_SECONDS}`, { signal }))
  return (await response.json()).pending
}

/**
 * @param {string} base
 * @param {string} id
 * @returns {Promise<ArrayBuffer>} The model's COMBINE archive.
 */
export async function fetchArchive(base, id) {
  const response = await checked(await fetch(`${base}/api/review/phlynx/archive?${new URLSearchParams({ id })}`))
  return response.arrayBuffer()
}

/**
 * Tells the server how a model is getting on.
 *
 * @param {string} base
 * @param {string} id
 * @param {'asking'|'loading'|'loaded'|'refused'|'failed'} state
 * @param {string} [detail]
 * @returns {Promise<boolean>} False when the model isn't this window's: another took it, or a later one replaced it.
 */
export async function reportState(base, id, state, detail = '') {
  const url = `${base}/api/review/phlynx/state?${new URLSearchParams({ id, state, window: WINDOW_ID })}`
  const response = await fetch(url, { method: 'POST', body: detail })
  if (response.status === 409) return false
  await checked(response)
  return true
}
