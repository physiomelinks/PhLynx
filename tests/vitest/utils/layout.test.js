import { afterEach, describe, expect, it, vi } from 'vitest'

import { isPageHidden, nextPaint } from '../../../src/utils/layout.js'

describe('nextPaint', () => {
  afterEach(() => vi.useRealTimers())

  it('resolves after the next animation frame and a timeout', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] })
    let done = false
    nextPaint().then(() => (done = true))
    await vi.advanceTimersToNextFrameAsync?.()
    await vi.advanceTimersByTimeAsync(20)
    expect(done).toBe(true)
  })
})

describe('isPageHidden', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['a hidden tab', { hidden: true }, true],
    ['a visible tab', { hidden: false }, false],
    ['no page, as in the CUFLynx exchange', undefined, false],
  ])('tells %s', (_, page, hidden) => {
    vi.stubGlobal('document', page)
    expect(isPageHidden()).toBe(hidden)
  })
})
