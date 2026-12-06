import { handleRequest } from '../../../src/services/libcellml/protocol.js'

/**
 * A Worker class that answers like workers/libcellmlWorker.js, running the operations on this thread and cloning
 * messages both ways as postMessage does. Install it with `vi.stubGlobal('Worker', FakeWorker)`.
 *
 * Its statics record and steer it: `instances`, each with its `url`, `options`, `messages` and `isTerminated`;
 * `messages`, every message any instance was sent; `failsToStart`, to throw on construction; `failsOnMessage`, to
 * answer each message with an error event. Reset them in a `beforeEach`.
 *
 * @param {() => object} libcellml Gives the libCellML instance the operations run with.
 */
export function createFakeWorker(libcellml) {
  return class FakeWorker {
    static instances = []
    static messages = []
    static failsToStart = false
    static failsOnMessage = false

    constructor(url, options) {
      if (FakeWorker.failsToStart) throw new Error('no workers here')
      this.url = String(url)
      this.options = options
      this.messages = []
      this.isTerminated = false
      FakeWorker.instances.push(this)
    }

    postMessage(message) {
      const request = structuredClone(message)
      this.messages.push(request)
      FakeWorker.messages.push(request)
      queueMicrotask(async () => {
        if (FakeWorker.failsOnMessage) return this.onerror(new Event('error'))
        const reply = await handleRequest(structuredClone(request), async () => libcellml())
        this.onmessage({ data: structuredClone(reply) })
      })
    }

    terminate() {
      this.isTerminated = true
    }
  }
}
