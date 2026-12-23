import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createLibraryGate, useModuleLibrary } from '../../../src/composables/useModuleLibrary.js'

/** A promise and the function that resolves it. */
function deferred() {
  let resolve
  const promise = new Promise((done) => (resolve = done))
  return { promise, resolve }
}

/** Whether `thenable` has settled once pending callbacks have run. */
async function isSettled(thenable) {
  let settled = false
  void Promise.resolve(thenable).then(() => (settled = true))
  await vi.advanceTimersByTimeAsync(0)
  return settled
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createLibraryGate', () => {
  it('stays pending until a load is tracked, then settles when it finishes', async () => {
    const gate = createLibraryGate()
    expect(await isSettled(gate)).toBe(false)
    const load = deferred()
    gate.track(load.promise)
    expect(await isSettled(gate)).toBe(false)
    load.resolve()
    expect(await isSettled(gate)).toBe(true)
  })

  it('settles at the deadline when a load hangs, and the load carries on', async () => {
    const gate = createLibraryGate({ deadlineMs: 20000 })
    const load = deferred()
    gate.track(load.promise)
    await vi.advanceTimersByTimeAsync(19999)
    expect(await isSettled(gate)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await isSettled(gate)).toBe(true)
  })

  it('settles after a failed load', async () => {
    const gate = createLibraryGate()
    gate.track(Promise.reject(new Error('offline'))).catch(() => {})
    expect(await isSettled(gate)).toBe(true)
  })

  it('waits on a later load too, once it is tracked', async () => {
    const gate = createLibraryGate()
    gate.track(Promise.resolve())
    expect(await isSettled(gate)).toBe(true)
    const later = deferred()
    gate.track(later.promise)
    expect(await isSettled(gate)).toBe(false)
    later.resolve()
    expect(await isSettled(gate)).toBe(true)
  })
})

describe('useModuleLibrary', () => {
  const setup = () => {
    const settings = ref({ source: 'a/b', ref: 'main', manifest: 'm.json' })
    const held = ref(false)
    const loads = []
    const load = vi.fn(() => {
      const next = deferred()
      loads.push(next)
      return next.promise
    })
    const library = useModuleLibrary({ settings: () => settings.value, held: () => held.value, load })
    return { settings, held, load, loads, ...library }
  }

  it('loads the built-in library, then the module library, and is ready after both', async () => {
    const { load, loads, ready, start } = setup()
    const builtIn = deferred()
    void start(() => builtIn.promise)
    expect(load).not.toHaveBeenCalled()
    builtIn.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledWith({ source: 'a/b', ref: 'main', manifest: 'm.json' })
    expect(await isSettled(ready)).toBe(false)
    loads[0].resolve()
    expect(await isSettled(ready)).toBe(true)
  })

  it('loads once, when Settings closes, however many fields changed', async () => {
    const { settings, held, load, loads, start } = setup()
    void start(() => Promise.resolve())
    await vi.advanceTimersByTimeAsync(0)
    loads[0].resolve()

    held.value = true
    settings.value = { ...settings.value, source: 'c/d' }
    await nextTick()
    settings.value = { ...settings.value, ref: 'dev' }
    await nextTick()
    expect(load).toHaveBeenCalledTimes(1)

    held.value = false
    await nextTick()
    expect(load).toHaveBeenCalledTimes(2)
    expect(load).toHaveBeenLastCalledWith({ source: 'c/d', ref: 'dev', manifest: 'm.json' })
  })

  it('does not load again when Settings closes unchanged', async () => {
    const { held, load, start } = setup()
    void start(() => Promise.resolve())
    await vi.advanceTimersByTimeAsync(0)
    held.value = true
    await nextTick()
    held.value = false
    await nextTick()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('makes later workspace loads wait on a library changed from Settings', async () => {
    const { settings, loads, ready, start } = setup()
    void start(() => Promise.resolve())
    await vi.advanceTimersByTimeAsync(0)
    loads[0].resolve()
    expect(await isSettled(ready)).toBe(true)

    settings.value = { ...settings.value, source: 'c/d' }
    await nextTick()
    expect(await isSettled(ready)).toBe(false)
    loads[1].resolve()
    expect(await isSettled(ready)).toBe(true)
  })
})
