// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { nextPaint } from '../../../src/utils/layout.js'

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
