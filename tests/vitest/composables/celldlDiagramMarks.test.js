import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDiagramMarks, ERROR_CLASS, FLASH_CLASS, LIVE_ISSUE_CLASS } from '../../../src/composables/celldlDiagramMarks.js'

/** A root holding a diagram with elements R and C. */
function diagram() {
  const root = document.createElement('div')
  root.innerHTML = '<div id="svg-container"><svg><g id="R"></g><g id="C"></g></svg></div>'
  const svg = root.querySelector('svg')
  return { root, svg, marks: createDiagramMarks(() => root, () => svg) }
}

const has = (svg, id, className) => svg.querySelector(`#${id}`).classList.contains(className)

describe('createDiagramMarks', () => {
  afterEach(() => vi.useRealTimers())

  it('marks a save’s issues, replacing the marks before, and a live check leaves them alone', () => {
    const { svg, marks } = diagram()
    marks.highlight(['R'])
    marks.highlight(['C'], { isLive: true })
    expect(has(svg, 'R', ERROR_CLASS)).toBe(true)
    expect(has(svg, 'C', LIVE_ISSUE_CLASS)).toBe(true)

    marks.highlight(['C'])
    expect(has(svg, 'R', ERROR_CLASS)).toBe(false)
    expect(has(svg, 'C', LIVE_ISSUE_CLASS)).toBe(false)
    expect(has(svg, 'C', ERROR_CLASS)).toBe(true)
  })

  it('clears every mark to serialise, and keeps live marks off until it is done', async () => {
    const { svg, marks } = diagram()
    marks.highlight(['R'])
    let finish
    const serialised = marks.whileSerialising(() => new Promise((resolve) => (finish = resolve)))
    expect(svg.querySelector(`.${ERROR_CLASS}`)).toBeNull()

    marks.highlight(['C'], { isLive: true })
    expect(has(svg, 'C', LIVE_ISSUE_CLASS)).toBe(false)

    finish('<svg/>')
    expect(await serialised).toBe('<svg/>')
    marks.highlight(['C'], { isLive: true })
    expect(has(svg, 'C', LIVE_ISSUE_CLASS)).toBe(true)
  })

  it('flashes one element at a time, for a moment', () => {
    vi.useFakeTimers()
    const { svg, marks } = diagram()
    marks.flash('R')
    marks.flash('C')
    expect(has(svg, 'R', FLASH_CLASS)).toBe(false)
    expect(has(svg, 'C', FLASH_CLASS)).toBe(true)
    vi.runAllTimers()
    expect(has(svg, 'C', FLASH_CLASS)).toBe(false)
  })
})
