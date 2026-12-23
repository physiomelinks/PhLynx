import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'

vi.mock('../../../src/utils/notify', () => {
  const notify = vi.fn()
  return { notify: Object.assign(notify, { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }
})

import { useFollowCuflynx } from '../../../src/composables/useFollowCuflynx'
import { notify } from '../../../src/utils/notify'

const BASE = 'http://127.0.0.1:8788'
const MODEL = { id: 'm1', title: 'AXON fit', filename: 'axon.omex', bytes: 3 }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

/** A CUFLynx on port 8788: it hands out `models` in turn, then holds each request until aborted. */
function fakeServer({ models = [], health = { app: 'CUFLynx', review: 1 }, claims = {} } = {}) {
  const calls = []
  const waiting = [...models]
  const fetch = vi.fn(async (address, { signal, method = 'GET', body } = {}) => {
    calls.push(address)
    const url = new URL(address)
    if (url.origin !== BASE) throw new TypeError('Failed to fetch')
    if (url.pathname === '/api/health') return json(health)
    if (url.pathname === '/api/review/phlynx') {
      if (waiting.length) return json({ pending: waiting.shift() })
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }
    if (url.pathname === '/api/review/phlynx/archive') return new Response(new Uint8Array([1, 2, 3]))
    if (method === 'POST') {
      const state = url.searchParams.get('state')
      states.push([url.searchParams.get('id'), state, body])
      return json({}, claims[state] ?? 200)
    }
  })
  const states = []
  vi.stubGlobal('fetch', fetch)
  return { calls, states }
}

/** Sets what the browser says about reaching this computer. */
const allowAccess = (state) =>
  vi.stubGlobal('navigator', { permissions: { query: vi.fn(async () => ({ state: typeof state === 'function' ? state() : state })) } })

const servePageFrom = (hostname) => vi.stubGlobal('location', { hostname })

describe('useFollowCuflynx', () => {
  let scope
  let state
  let load
  let confirm

  /** Starts following with the setting as `on`. */
  function start(on = true) {
    state = reactive({ on, dialog: false, unsaved: false })
    scope = effectScope()
    return scope.run(() =>
      useFollowCuflynx({
        enabled: () => state.on,
        isDialogOpen: () => state.dialog,
        hasUnsavedChanges: () => state.unsaved,
        confirm,
        load,
      })
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    allowAccess('granted')
    servePageFrom('phlynx.com')
    load = vi.fn(async () => {})
    confirm = vi.fn(async () => true)
  })

  afterEach(async () => {
    state.on = false
    await nextTick()
    scope.stop()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('requests nothing while the setting is off', async () => {
    const { calls } = fakeServer({ models: [MODEL] })
    start(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls).toEqual([])
  })

  it('finds the server and loads each model it sends, reporting how it went', async () => {
    const { states } = fakeServer({ models: [MODEL, { ...MODEL, id: 'm2', filename: 'b.omex' }] })
    start()
    await vi.waitFor(() => expect(states.map(([id, s]) => `${id} ${s}`)).toEqual(['m1 loading', 'm1 loaded', 'm2 loading', 'm2 loaded']))
    expect(load.mock.calls.map(([archive, name]) => [archive.byteLength, name])).toEqual([[3, 'axon.omex'], [3, 'b.omex']])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks before replacing unsaved changes, and keeps them on a no', async () => {
    const { states } = fakeServer({ models: [MODEL] })
    confirm.mockResolvedValue(false)
    start()
    state.unsaved = true
    await vi.waitFor(() => expect(states.map(([, s]) => s)).toEqual(['asking', 'refused']))
    expect(load).not.toHaveBeenCalled()
  })

  it('names its window the same way in every report', async () => {
    const { calls, states } = fakeServer({ models: [MODEL] })
    start()
    await vi.waitFor(() => expect(states).toHaveLength(2))
    const names = calls.filter((c) => c.includes('/state?')).map((c) => new URL(c).searchParams.get('window'))
    expect(names[0]).toMatch(/^\w+$/)
    expect(names[1]).toBe(names[0])
  })

  it('waits for an open dialog to close', async () => {
    const { states } = fakeServer({ models: [MODEL] })
    start()
    state.dialog = true
    await vi.waitFor(() => expect(notify.info).toHaveBeenCalled())
    expect(load).not.toHaveBeenCalled()
    state.dialog = false
    await vi.waitFor(() => expect(states.map(([, s]) => s)).toEqual(['asking', 'loading', 'loaded']))
  })

  it('drops a model waiting for a dialog once the setting is off', async () => {
    const { states } = fakeServer({ models: [MODEL] })
    start()
    state.dialog = true
    await vi.waitFor(() => expect(notify.info).toHaveBeenCalled())
    state.on = false
    await vi.waitFor(() => expect(states.map(([, s]) => s)).toEqual(['asking', 'refused']))
    state.dialog = false
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(states).toHaveLength(2)
    expect(load).not.toHaveBeenCalled()
  })

  it('drops a model accepted after the setting went off', async () => {
    const { states } = fakeServer({ models: [MODEL] })
    let answer
    confirm.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    start()
    state.unsaved = true
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled())
    state.on = false
    await nextTick()
    answer(true)
    await vi.waitFor(() => expect(states.map(([, s]) => s)).toEqual(['asking', 'refused']))
    expect(load).not.toHaveBeenCalled()
  })

  it('drops a model whose archive arrives after the setting went off', async () => {
    const { states } = fakeServer({ models: [MODEL] })
    const answer = fetch.getMockImplementation()
    fetch.mockImplementation(async (address, options) => {
      if (address.includes('/archive')) {
        state.on = false
        await nextTick()
      }
      return answer(address, options)
    })
    start()
    await vi.waitFor(() => expect(states.map(([, s]) => s)).toEqual(['loading', 'refused']))
    expect(load).not.toHaveBeenCalled()
  })

  it('leaves a model another window took', async () => {
    const { states } = fakeServer({ models: [MODEL], claims: { loading: 409 } })
    start()
    await vi.waitFor(() => expect(notify.info).toHaveBeenCalled())
    expect(states).toHaveLength(1)
    expect(load).not.toHaveBeenCalled()
  })

  it('reports why a model failed to load, and goes on following', async () => {
    const { states } = fakeServer({ models: [MODEL, { ...MODEL, id: 'm2' }] })
    load.mockRejectedValueOnce(new Error('missing manifest.xml'))
    start()
    await vi.waitFor(() => expect(states.at(-1)).toEqual(['m2', 'loaded', '']))
    expect(states[1]).toEqual(['m1', 'failed', 'missing manifest.xml'])
  })

  it('says when CUFLynx is too old', async () => {
    fakeServer({ health: { app: 'CUFLynx' } })
    start()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'CUFLynx is too old to follow' })))
  })

  it('requests nothing when the browser has yet to ask, until the setting is turned on', async () => {
    let access = 'prompt'
    allowAccess(() => access)
    const { calls, states } = fakeServer({ models: [MODEL] })
    start()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'PhLynx can’t reach CUFLynx' })))
    expect(calls).toEqual([])
    state.on = false
    await nextTick()
    state.on = true
    await vi.waitFor(() => expect(states.at(-1)?.[1]).toBe('loaded'))
  })

  it.each(['localhost', 'phlynx.localhost', '127.0.0.1', '[::1]'])(
    'follows after a refresh from %s, where the browser never asks',
    async (hostname) => {
      servePageFrom(hostname)
      allowAccess('prompt')
      const { states } = fakeServer({ models: [MODEL] })
      start()
      await vi.waitFor(() => expect(states.at(-1)?.[1]).toBe('loaded'))
    }
  )

  it.each(['staging.phlynx.com', 'localhost.example.com', '127.example.com'])(
    'requests nothing after a refresh from %s while the browser has yet to ask',
    async (hostname) => {
      servePageFrom(hostname)
      allowAccess('prompt')
      const { calls } = fakeServer({ models: [MODEL] })
      start()
      await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'PhLynx can’t reach CUFLynx' })))
      expect(calls).toEqual([])
    }
  )
})
