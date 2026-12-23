// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/services/math/analyzeMath.js', () => ({
  analyzeMathBatch: (items) => items.map(({ key, xml }) => ({ key, analysis: { inline: xml } })),
}))

/** Answers like workers/mathWorker.js; or fails to start, to run, or to take a message. */
class FakeWorker {
  static instances = []
  static failsToStart = false
  static failsOnMessage = false
  static throwsOnPost = false
  static replyError = null
  constructor(url, options) {
    if (FakeWorker.failsToStart) throw new Error('no workers here')
    this.url = String(url)
    this.options = options
    this.messages = []
    this.isTerminated = false
    FakeWorker.instances.push(this)
  }
  postMessage(message) {
    if (FakeWorker.throwsOnPost) throw new Error('could not clone')
    this.messages.push(structuredClone(message))
    queueMicrotask(() => {
      if (FakeWorker.failsOnMessage) return this.onerror(new Event('error'))
      if (FakeWorker.replyError) return this.onmessage({ data: { id: message.id, error: FakeWorker.replyError } })
      const result = message.items.map(({ key, xml }) => ({ key, analysis: { worker: xml } }))
      this.onmessage({ data: { id: message.id, result } })
    })
  }
  terminate() {
    this.isTerminated = true
  }
}

describe('analyzeBatchInBackground', () => {
  let analyzeBatchInBackground, analyzeInBackground

  async function loadClient() {
    vi.resetModules()
    ;({ analyzeBatchInBackground, analyzeInBackground } =
      await import('../../../../src/services/math/mathWorkerClient.js'))
  }

  beforeEach(async () => {
    FakeWorker.instances = []
    FakeWorker.failsToStart = false
    FakeWorker.failsOnMessage = false
    FakeWorker.throwsOnPost = false
    FakeWorker.replyError = null
    vi.stubGlobal('Worker', FakeWorker)
    await loadClient()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('analyses in one module worker', async () => {
    const results = await Promise.all([
      analyzeBatchInBackground([{ key: 'a', xml: '<a/>' }]),
      analyzeInBackground('<b/>'),
    ])

    expect(results).toEqual([[{ key: 'a', analysis: { worker: '<a/>' } }], { worker: '<b/>' }])
    expect(FakeWorker.instances).toHaveLength(1)
    const [worker] = FakeWorker.instances
    expect(worker.url).toMatch(/workers\/mathWorker\.js/)
    expect(worker.options).toEqual({ type: 'module' })
    expect(worker.messages).toEqual([
      { id: 1, items: [{ key: 'a', xml: '<a/>' }] },
      { id: 2, items: [{ key: '', xml: '<b/>' }] },
    ])
  })

  it("rejects with an Error carrying the worker's message", async () => {
    FakeWorker.replyError = 'Bad math'
    const error = await analyzeInBackground('<a/>').catch((thrown) => thrown)

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('Bad math')
  })

  it('analyses inline where there are no Workers', async () => {
    vi.stubGlobal('Worker', undefined)
    await loadClient()

    await expect(analyzeInBackground('<a/>')).resolves.toEqual({ inline: '<a/>' })
  })

  it('analyses inline when the worker fails to start, without trying again', async () => {
    FakeWorker.failsToStart = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(analyzeInBackground('<a/>')).resolves.toEqual({ inline: '<a/>' })
    await analyzeInBackground('<b/>')
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it('reruns pending requests inline when the worker fails, and stops using it', async () => {
    FakeWorker.failsOnMessage = true
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const results = await Promise.all([analyzeInBackground('<a/>'), analyzeInBackground('<b/>')])
    expect(results).toEqual([{ inline: '<a/>' }, { inline: '<b/>' }])
    const [worker] = FakeWorker.instances
    expect(worker.isTerminated).toBe(true)

    await analyzeInBackground('<c/>')
    expect(FakeWorker.instances).toHaveLength(1)
    expect(worker.messages).toHaveLength(2)
  })

  it('rejects, rather than leaving the request pending, when the message cannot be posted', async () => {
    FakeWorker.throwsOnPost = true

    await expect(analyzeInBackground('<a/>')).rejects.toThrow('could not clone')
  })
})
