import { describe, expect, it } from 'vitest'

import { overlaps } from '../../../../src/services/bioView/rects.js'
import { runFcoseLayout } from '../../../../src/services/layouts/cytoscape.js'
import { separateRects } from '../../../../src/services/layouts/separate.js'

const pairs = (rects) => rects.flatMap((a, i) => rects.slice(i + 1).map((b) => [a, b]))
const crowded = (rects) => pairs(rects).filter(([a, b]) => overlaps(a, b, 60))

describe('module overlap', () => {
  it('moves a row of wide modules apart the shorter way, up and down', () => {
    const rects = [
      { x: 75, y: -60, width: 663, height: 120 },
      { x: -276, y: -60, width: 553, height: 120 },
      { x: -687, y: -60, width: 561, height: 120 },
    ]
    separateRects(rects)
    expect(crowded(rects)).toEqual([])
    expect(rects.map(({ x }) => x)).toEqual([75, -276, -687])
  })

  it('leaves modules with room between them where they are, and parts those in one place', () => {
    const clear = [
      { x: 0, y: 0, width: 100, height: 50 },
      { x: 300, y: 0, width: 100, height: 50 },
    ]
    separateRects(clear)
    expect(clear.map(({ x, y }) => [x, y])).toEqual([[0, 0], [300, 0]])

    const stacked = Array.from({ length: 12 }, () => ({ x: 0, y: 0, width: 300, height: 120 }))
    separateRects(stacked)
    expect(crowded(stacked)).toEqual([])
  })

  it.each([
    ['a row of three', [663, 553, 561], [[0, 1], [1, 2]]],
    ['a star of eight', Array(8).fill(400), [1, 2, 3, 4, 5, 6, 7].map((i) => [0, i])],
    ['four unconnected', Array(4).fill(400), []],
    ['forty', Array(40).fill(300), Array.from({ length: 39 }, (_, i) => [i, (i * 7 + 3) % 40])],
  ])('never overlaps the modules of %s, whatever the random start', async (_, widths, links) => {
    const edges = links.map(([a, b], i) => ({ id: `e${i}`, source: `n${a}`, target: `n${b}` }))
    for (let run = 0; run < 20; run++) {
      const nodes = widths.map((width, i) => ({ id: `n${i}`, dimensions: { width, height: 120 } }))
      await runFcoseLayout(nodes, edges)
      expect(crowded(nodes.map(({ position, dimensions }) => ({ ...position, ...dimensions })))).toEqual([])
    }
  })
})
