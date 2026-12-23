import { describe, expect, it } from 'vitest'

import { dispatchSyntheticMove, edgeAutoscrollStep } from '../../../src/utils/autoscroll.js'

/** A container 100 px high holding 300 px, scrolled to `scrollTop`. */
const box = (scrollTop) => ({ clientHeight: 100, scrollHeight: 300, scrollTop })

describe('edgeAutoscrollStep', () => {
  it('leaves the container alone away from its edges', () => {
    const el = box(50)
    expect(edgeAutoscrollStep(el, 50, 20, 10)).toBe(false)
    expect(el.scrollTop).toBe(50)
  })

  it('scrolls up near the top, faster nearer the edge', () => {
    const near = box(50)
    const nearer = box(50)
    expect(edgeAutoscrollStep(near, 10, 20, 10)).toBe(true)
    expect(edgeAutoscrollStep(nearer, 0, 20, 10)).toBe(true)
    expect(near.scrollTop).toBe(45)
    expect(nearer.scrollTop).toBe(40)
  })

  it('scrolls at full speed above the container', () => {
    const el = box(50)
    edgeAutoscrollStep(el, -30, 20, 10)
    expect(el.scrollTop).toBe(40)
  })

  it('scrolls down near the bottom', () => {
    const el = box(50)
    expect(edgeAutoscrollStep(el, 90, 20, 10)).toBe(true)
    expect(el.scrollTop).toBe(55)
  })

  it('stops at either end', () => {
    const top = box(3)
    edgeAutoscrollStep(top, 0, 20, 10)
    expect(top.scrollTop).toBe(0)
    expect(edgeAutoscrollStep(top, 0, 20, 10)).toBe(false)

    const bottom = box(198)
    edgeAutoscrollStep(bottom, 100, 20, 10)
    expect(bottom.scrollTop).toBe(200)
    expect(edgeAutoscrollStep(bottom, 100, 20, 10)).toBe(false)
  })
})

describe('dispatchSyntheticMove', () => {
  it('sends a pointer move then a mouse move at the point, with the button held', () => {
    const seen = []
    const listen = (event) => seen.push([event.type, event.clientX, event.clientY, event.buttons])
    document.addEventListener('pointermove', listen)
    document.addEventListener('mousemove', listen)
    try {
      dispatchSyntheticMove(3, 4, 7)
    } finally {
      document.removeEventListener('pointermove', listen)
      document.removeEventListener('mousemove', listen)
    }
    expect(seen).toEqual([
      ['pointermove', 3, 4, 1],
      ['mousemove', 3, 4, 1],
    ])
  })
})
