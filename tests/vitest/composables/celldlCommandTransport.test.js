import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef, watch } from 'vue'

import { createCommandTransport } from '../../../src/composables/celldlCommandTransport.js'

afterEach(() => vi.useRealTimers())

/** A transport whose commands are recorded as the editor's prop watcher would see them. */
function setUp(timeout = 1000) {
  const command = shallowRef(null)
  const seen = []
  watch(command, (next) => seen.push(next), { flush: 'sync' })
  return { ...createCommandTransport(command, timeout), command, seen }
}

describe('createCommandTransport', () => {
  it('sends commands given in one tick one a tick, in order', async () => {
    const { send, seen } = setUp()
    send({ n: 1 })
    send({ n: 2 })
    send({ n: 3 })
    expect(seen).toEqual([{ n: 1 }])
    await nextTick()
    await nextTick()
    await nextTick()
    expect(seen).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
  })

  it('hands each reply to the command sent with its kind, and no other', async () => {
    const { sendAwaiting, settle, seen } = setUp()
    const first = sendAwaiting((kind) => ({ command: 'file', kind }), 'answer')
    const kind = seen[0].kind
    expect(kind).toMatch(/^phlynx-\d+$/)
    expect(settle({ kind: 'phlynx-unknown' })).toBe(false)
    expect(settle({})).toBe(false)
    expect(settle({ kind, data: 'x' })).toBe(true)
    await expect(first).resolves.toEqual({ kind, data: 'x' })
    // Settled once only.
    expect(settle({ kind })).toBe(false)
  })

  it('gives up on a command not answered in time, naming what it asked for', async () => {
    vi.useFakeTimers()
    const { sendAwaiting, settle, seen } = setUp(50)
    const waiting = sendAwaiting((kind) => ({ kind }), 'return its diagram')
    const failed = expect(waiting).rejects.toThrow("The CellDL editor didn't return its diagram in time")
    await vi.advanceTimersByTimeAsync(60)
    await failed
    expect(settle({ kind: seen[0].kind })).toBe(false)
  })
})
