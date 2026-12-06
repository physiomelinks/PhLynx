/**
 * The request bookkeeping shared by the clients of PhLynx's request-and-reply workers (the math and libCellML
 * workers). A client starts its worker on first use; where Workers are unavailable (tests, a failed start) every
 * request runs inline instead, and requests still pending when the worker fails rerun inline, after which the worker
 * is not used again.
 */

/**
 * Makes a client for one worker.
 *
 * @param {object} options
 * @param {() => Worker} options.createWorker - Starts the worker. It stays in the client's own module, so the
 *   bundler can find the worker's file from its `new Worker(new URL(...))`.
 * @param {(error: *) => Error} options.readError - Turns a reply's `error` into what the request rejects with.
 * @param {string} options.failedMessage - Logged when the worker fails while running.
 * @param {string} options.startFailedMessage - Logged when the worker cannot be started.
 * @returns {(message: object, runInline: () => Promise<*>) => Promise<*>} Sends `message` (given an `id`) to the
 *   worker and resolves with its reply's `result`, or runs `runInline` when the worker can't be used.
 */
export function createWorkerClient({ createWorker, readError, failedMessage, startFailedMessage }) {
  let activeWorker = null
  let isWorkerUnavailable = false
  let nextRequestId = 1
  const pendingRequests = new Map() // request id -> { resolve, reject, runInline }

  /** Stops using the worker, rerunning its pending requests inline. */
  function abandonWorker() {
    for (const request of pendingRequests.values()) request.runInline()
    pendingRequests.clear()
    activeWorker?.terminate()
    activeWorker = null
    isWorkerUnavailable = true
  }

  /**
   * Starts the worker on first use.
   *
   * @returns {Worker|null} The worker, or null when it can't be used.
   */
  function getWorker() {
    if (activeWorker || isWorkerUnavailable || typeof Worker === 'undefined') return activeWorker
    try {
      activeWorker = createWorker()
      activeWorker.onmessage = ({ data }) => {
        const request = pendingRequests.get(data.id)
        if (!request) return
        pendingRequests.delete(data.id)
        data.error ? request.reject(readError(data.error)) : request.resolve(data.result)
      }
      activeWorker.onerror = (event) => {
        console.error(failedMessage, event)
        abandonWorker()
      }
    } catch (error) {
      console.warn(startFailedMessage, error)
      activeWorker = null
      isWorkerUnavailable = true
    }
    return activeWorker
  }

  return function request(message, runInline) {
    const worker = getWorker()
    if (!worker) return runInline()

    return new Promise((resolve, reject) => {
      const id = nextRequestId++
      pendingRequests.set(id, { resolve, reject, runInline: () => runInline().then(resolve, reject) })
      try {
        worker.postMessage({ id, ...message })
      } catch (error) {
        pendingRequests.delete(id)
        reject(error)
      }
    })
  }
}
