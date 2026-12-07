import { Position } from '@vue-flow/core'
import { describe, expect, it } from 'vitest'

import {
  facetSlots,
  fitCellRect,
  cornerLipids,
  leafletCorners,
  leafletDistance,
  leafletFoldEnds,
  leafletPath,
  leafletSides,
  NECK,
  CHANNEL_CORNER,
  neckPocket,
  notchPath,
  pitchBetween,
  proteinPlacement,
  roundedRectPath,
  slotPositions,
  FOLD,
  MEMBRANE_BAND_HALF,
  NECK_MOUTH_HALF,
  foldPocket,
} from '../../../../src/services/bioView/geometry.js'
import { CELL_RADIUS, FACET_INSET, MIN_CELL, SLOT_PITCH, proteinLabelWidth } from '../../../../src/services/bioView/metrics.js'

const cell = { x: 0, y: 0, width: 400, height: 300 }

describe('physiological view geometry', () => {
  it('spreads apical slots along the top edge, centred, a pitch apart', () => {
    expect(slotPositions(cell, 'apical', 3)).toEqual([
      { x: 200 - SLOT_PITCH, y: 0 },
      { x: 200, y: 0 },
      { x: 200 + SLOT_PITCH, y: 0 },
    ])
    expect(slotPositions(cell, 'basolateral', 1)).toEqual([{ x: 200, y: 300 }])
  })

  it('gives each side of the lateral facet its own row down the cell', () => {
    expect(slotPositions(cell, 'lateral-left', 2).map((s) => s.x)).toEqual([0, 0])
    expect(slotPositions(cell, 'lateral-right', 1)).toEqual([{ x: 400, y: 150 }])
  })

  it('keeps the slots of a span facing a gap within the gap’s stretch of its side, centred on it', () => {
    const window = (from, to) => ({
      facets: [{ id: 'right', label: 'Right', edge: 'right', from: 0, to: 1, window: [from, to] }],
      processes: [],
    })
    // Within the side's own stretch: centred on the gap's.
    expect(slotPositions(cell, 'right', 2, window(100, 200))).toEqual([
      { x: 400, y: 150 - SLOT_PITCH / 2 },
      { x: 400, y: 150 + SLOT_PITCH / 2 },
    ])
    expect(slotPositions(cell, 'right', 1, window(0, 100))).toEqual([{ x: 400, y: (FACET_INSET + 100) / 2 }])
    // Too short for them, they run past its ends evenly.
    expect(slotPositions(cell, 'right', 3, window(180, 200)).map((slot) => slot.y)).toEqual([
      190 - SLOT_PITCH,
      190,
      190 + SLOT_PITCH,
    ])
    // A window as long as the side changes nothing.
    expect(slotPositions(cell, 'right', 2, window(0, 300))).toEqual(slotPositions(cell, 'lateral-right', 2))
  })

  it('turns each protein so its outside faces out of the cell', () => {
    expect(proteinPlacement(cell, 'apical', 0, 1)).toEqual({ x: 200, y: 0, rotation: 0, outward: Position.Top })
    expect(proteinPlacement(cell, 'basolateral', 0, 1)).toMatchObject({ rotation: 180, outward: Position.Bottom })
    expect(proteinPlacement(cell, 'lateral-left', 0, 1)).toMatchObject({ x: 0, rotation: -90, outward: Position.Left })
    expect(proteinPlacement(cell, 'lateral-right', 0, 1)).toMatchObject({ x: 400, rotation: 90, outward: Position.Right })
  })

  it('puts a drop slot on each protein drawn on a part, and a spare one a pitch past the last', () => {
    for (const [part, count] of [['apical', 2], ['basolateral', 3], ['lateral-left', 2], ['lateral-right', 1]]) {
      const drawn = Array.from({ length: count }, (_, order) => proteinPlacement(cell, part, order, count))
      const slots = facetSlots(cell, part, count)
      expect(slots.slice(0, -1).map(({ x, y }) => ({ x, y }))).toEqual(drawn.map(({ x, y }) => ({ x, y })))
      const [last, spare] = slots.slice(-2)
      expect(spare).toMatchObject({ order: count, spare: true })
      expect(Math.hypot(spare.x - last.x, spare.y - last.y)).toBe(SLOT_PITCH)
      expect(slots.filter((slot) => slot.spare)).toHaveLength(1)
    }
    expect(facetSlots(cell, 'apical', 0)).toEqual([{ x: 200, y: 0, order: 0, spare: true }])
    expect(facetSlots(cell, 'apical', 2, undefined, { spare: false }).map((slot) => slot.spare)).toEqual([false, false])
  })

  it('grows a cell to fit its proteins and a spare slot, never shrinking it', () => {
    expect(fitCellRect({ x: 5, y: 6, width: 0, height: 0 }, {})).toEqual({ x: 5, y: 6, ...MIN_CELL })
    const wide = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { apical: 5 })
    expect(facetSlots(wide, 'apical', 5)[0].x).toBeGreaterThanOrEqual(FACET_INSET)
    expect(facetSlots(wide, 'apical', 5).at(-1).x).toBeLessThanOrEqual(wide.width - FACET_INSET)
    expect(fitCellRect({ x: 0, y: 0, width: 2000, height: 900 }, { apical: 1 })).toMatchObject({ width: 2000, height: 900 })
    const tall = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { 'lateral-left': 4, 'lateral-right': 1 })
    expect(facetSlots(tall, 'lateral-left', 4).at(-1).y).toBeLessThanOrEqual(tall.height - FACET_INSET)
  })

  it('spaces a top or bottom row out so neighbouring names keep clear, and caps very long ones', () => {
    const short = proteinLabelWidth('NHE3')
    const long = proteinLabelWidth('Sodium_glucose_cotransporter')
    expect(pitchBetween(short, short)).toBe(SLOT_PITCH)
    expect(long).toBe(proteinLabelWidth('Sodium_glucose_cotransporter_with_an_even_longer_name'))
    expect(proteinLabelWidth('NHE3', 'Na⁺ · H⁺ · Cl⁻ · K⁺ · HCO₃⁻')).toBeGreaterThan(short)

    // The names' boxes, centred under their slots, don't meet.
    const widths = [short, long, long]
    const slots = facetSlots(cell, 'apical', 3, undefined, { widths })
    for (let i = 1; i < 3; i++) {
      expect(slots[i].x - slots[i - 1].x).toBeGreaterThanOrEqual((widths[i] + widths[i - 1]) / 2)
    }
    // Still centred, with the spare a pitch past the last name.
    expect((slots[0].x + slots[2].x) / 2).toBeCloseTo(200)
    expect(slots[3].x - slots[2].x).toBe(pitchBetween(long))
    expect(slots.slice(0, 3).map(({ x }) => x)).toEqual(
      [0, 1, 2].map((order) => proteinPlacement(cell, 'apical', order, 3, undefined, widths).x)
    )
    // A side's rows run down it, where names don't meet: no change there.
    expect(slotPositions(cell, 'lateral-left', 2, undefined, widths)).toEqual(slotPositions(cell, 'lateral-left', 2))

    // The cell grows to fit them.
    const fitted = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { apical: 3 }, undefined, { apical: widths })
    expect(fitted.width).toBeGreaterThan(fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { apical: 3 }).width)
    const row = facetSlots(fitted, 'apical', 3, undefined, { widths })
    expect(row[0].x).toBeGreaterThanOrEqual(FACET_INSET)
    expect(row.at(-1).x).toBeLessThanOrEqual(fitted.width - FACET_INSET)
  })

  it('measures how far a point is from a cell’s rounded outline, negative inside', () => {
    expect(leafletDistance(cell, { x: 200, y: -5 })).toBe(5)
    expect(leafletDistance(cell, { x: 200, y: 6 })).toBe(-6)
    expect(leafletDistance(cell, { x: 200, y: 150 })).toBe(-150)
    // At a rect corner, outside the rounded one by the radius' diagonal.
    expect(leafletDistance(cell, { x: 0, y: 0 })).toBeCloseTo(40 * Math.SQRT2 - 40)
  })

  it('splits a leaflet into straight sides of whole lipids and the corner arcs between them', () => {
    const sides = leafletSides(203, 100)
    // 123 of straight top and bottom hold 25 lipids, squeezed to fill it; 20 of left and right hold 4.
    expect(sides.map(({ edge, length }) => [edge, length])).toEqual([
      ['top', 125],
      ['right', 20],
      ['bottom', 125],
      ['left', 20],
    ])
    expect(sides[0].transform).toBe(`translate(40 0) rotate(0) scale(${123 / 125} 1)`)
    expect(sides[1].transform).toBe('translate(203 40) rotate(90) scale(1 1)')
    // A corner's quarter turn of radius 40 is 62.8 long: 13 lipids, the same on every leaflet.
    expect(cornerLipids(203, 100)).toBe(13)
    expect(cornerLipids(10, 10)).toBe(2)
    // The arcs are the outline's own corners, grown with it.
    const arcs = (path) => path.match(/A [^A-Z]*/g).map((arc) => arc.trim()).sort()
    expect(arcs(leafletCorners(203, 100, 7))).toEqual(arcs(leafletPath(203, 100, 7)))
    expect(leafletCorners(203, 100, 7)).toMatch(/^M -7 40 A 47 47 0 0 1 40 -7 /)
    // Too small a corner for the inner leaflet: none.
    expect(leafletCorners(10, 10, -7)).toBe('')
    expect(leafletSides(60, 60)).toEqual([])
  })

  it('outlines a rounded cell', () => {
    expect(roundedRectPath({ x: 0, y: 0, width: 100, height: 50 }, 10)).toBe(
      'M 10 0 H 90 A 10 10 0 0 1 100 10 V 40 A 10 10 0 0 1 90 50 H 10 A 10 10 0 0 1 0 40 V 10 A 10 10 0 0 1 10 0 Z'
    )
  })
})

describe('a fold', () => {
  const rect = { x: 100, y: 50, width: 600, height: 500 }
  const shape = {
    facets: [
      { id: 'top', label: 'Top', edge: 'top' },
      { id: 'tubule', label: 'T-tubule', fold: 'top', depth: 300 },
    ],
    processes: [],
  }

  it('comes in near the far end of its side, as deep as it is given, short of the cell’s far side', () => {
    expect(foldPocket(rect, shape.facets[1])).toEqual({ edge: 'top', at: 600 - 40 - 24 - 38, half: 38, depth: 300 })
    expect(foldPocket(rect, { fold: 'left', depth: 900 })).toMatchObject({ edge: 'left', at: 500 - 40 - 24 - 38, depth: 560 })
  })

  it('has its proteins down its two walls in turn, each facing into its lumen', () => {
    const first = proteinPlacement(rect, 'tubule', 0, 3, shape)
    const second = proteinPlacement(rect, 'tubule', 1, 3, shape)
    const third = proteinPlacement(rect, 'tubule', 2, 3, shape)
    expect(first).toMatchObject({ x: 100 + 498 - 38, y: 50 + 30 + 32, rotation: 90 })
    expect(second).toMatchObject({ x: 100 + 498 + 38, y: first.y, rotation: -90 })
    expect(third).toMatchObject({ x: first.x, y: first.y + 88 })
    // The spare slot is the next place down.
    expect(facetSlots(rect, 'tubule', 1, shape).at(-1)).toMatchObject({ x: second.x, y: second.y, order: 1, spare: true })
  })

  it('has them down the one wall, from further in, where it is drawn facing an organelle', () => {
    const facing = { facets: [{ ...shape.facets[1], lead: 120, facing: true }], processes: [] }
    const [a, b] = [0, 1].map((order) => proteinPlacement(rect, 'tubule', order, 2, facing))
    expect([a.x, b.x]).toEqual([560, 560])
    expect([a.y, b.y]).toEqual([50 + 120 + 32, 50 + 120 + 32 + 88])
  })

  it('has them down the wall a gap lies along, centred on the gap’s stretch of it, the next slot past them', () => {
    const high = { facets: [{ ...shape.facets[1], window: [200, 260], facing: 'high' }], processes: [] }
    const [a, b] = [0, 1].map((order) => proteinPlacement(rect, 'tubule', order, 2, high))
    expect([a.x, b.x]).toEqual([100 + 498 + 38, 100 + 498 + 38])
    expect([a.y, b.y]).toEqual([50 + 230 - 44, 50 + 230 + 44])
    expect(a.rotation).toBe(-90)
    expect(facetSlots(rect, 'tubule', 0, high)).toEqual([{ x: a.x, y: 50 + 230, order: 0, spare: true }])
  })

  it('takes the far end of its side from the side’s own proteins, and makes the cell big enough to hold it', () => {
    const plain = { facets: [shape.facets[0]], processes: [] }
    expect(slotPositions(rect, 'top', 1, shape)[0].x).toBeLessThan(slotPositions(rect, 'top', 1, plain)[0].x)
    const fitted = fitCellRect({ x: 0, y: 0, width: 100, height: 100 }, { tubule: 4 }, shape)
    expect(fitted.height).toBeGreaterThanOrEqual(300 + 40)
    expect(fitted.width).toBeGreaterThan(fitCellRect({ x: 0, y: 0, width: 100, height: 100 }, {}, plain).width)
  })

  it('is followed by the outline, the strips of the bilayer and its rounded end', () => {
    const folds = [foldPocket(rect, shape.facets[1])]
    expect(leafletPath(600, 500, 0, folds)).toContain('H 460 V 262 A 38 38 0 0 0 536 262 V 0')
    // Grown outward, the pocket narrows.
    expect(leafletPath(600, 500, 7, folds)).toContain('H 467 V 262 A 31 31 0 0 0 529 262 V -7')
    expect(leafletPath(600, 500, 0, [])).toBe(leafletPath(600, 500))
    const sides = leafletSides(600, 500, folds)
    expect(sides.filter((side) => side.edge === 'top')).toHaveLength(4)
    expect(sides.filter((side) => side.transform.includes('rotate(0) translate(') && side.transform.includes('rotate(90)'))).toHaveLength(2)
    expect(leafletSides(600, 500)).toHaveLength(4)
    const [end] = leafletFoldEnds(600, 500, folds)
    expect(end).toMatchObject({ edge: 'top', transform: 'translate(40 0)', d: 'M 420 262 A 38 38 0 0 0 496 262' })
    expect(end.lipids).toBe(Math.round((Math.PI * 38) / 5))
  })
})

describe('a neck', () => {
  const rect = { x: 0, y: 0, width: 900, height: 260 }
  const shape = {
    facets: [
      { id: 'os', label: 'OS', edge: 'top', from: 0, to: 0.5 },
      { id: 'is', label: 'IS', edge: 'top', from: 0.5, to: 1 },
      { id: 'tip', label: 'Tip', edge: 'left', from: 0, to: 1 },
    ],
    necks: [
      { edge: 'top', at: 0.5 },
      { edge: 'bottom', at: 0.5 },
    ],
    processes: [],
  }

  it('pinches each side in to the channel’s wall with a flat pocket, its mouth clear of the corners', () => {
    expect(neckPocket(rect, shape.necks[0])).toEqual({
      edge: 'top',
      at: 450,
      half: NECK.half,
      depth: 130 - NECK.open,
      flat: true,
    })
    // Clear of the cell's corner, and of its own mouth's rounded corner.
    expect(neckPocket(rect, { edge: 'top', at: 0.01 }).at).toBe(2 * 40 + NECK.half)
    expect(neckPocket({ width: 300, height: 600 }, { edge: 'left', at: 0.5 })).toMatchObject({ at: 300, depth: 122 })
  })

  it('keeps the proteins either side of it as far from each body’s end as from a cell’s corners', () => {
    expect(NECK_MOUTH_HALF).toBe(NECK.half + FACET_INSET)
    for (const count of [1, 3]) {
      const before = slotPositions(rect, 'os', count, shape)
      const after = slotPositions(rect, 'is', count, shape)
      expect(Math.max(...before.map((slot) => slot.x))).toBeLessThanOrEqual(450 - NECK_MOUTH_HALF)
      expect(Math.min(...after.map((slot) => slot.x))).toBeGreaterThanOrEqual(450 + NECK_MOUTH_HALF)
    }
    // A side it doesn't pinch is spread as it was.
    const plain = { ...shape, necks: undefined }
    expect(slotPositions(rect, 'tip', 2, shape)).toEqual(slotPositions(rect, 'tip', 2, plain))
  })

  it('makes the cell long enough for the pockets and the proteins beside them, and wide enough for the channel', () => {
    const fitted = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { os: 4 }, shape)
    const plain = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { os: 4 }, { ...shape, necks: undefined })
    expect(fitted.width).toBeGreaterThan(plain.width)
    // Four proteins fit their stretch, beside the pocket's mouth.
    const slots = slotPositions(fitted, 'os', 4, shape)
    expect(Math.min(...slots.map((slot) => slot.x))).toBeGreaterThanOrEqual(FACET_INSET)
    expect(Math.max(...slots.map((slot) => slot.x))).toBeLessThanOrEqual(fitted.width / 2 - NECK_MOUTH_HALF)
    // Across the necked sides it needs the channel and both bodies' straight ends, however short it is otherwise; along
    // them, the pocket, its mouth's corners and the cell's own.
    const tiny = { facets: [], necks: shape.necks, processes: [] }
    const least = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, {}, tiny, {}, { width: 0, height: 0 })
    expect(least.height).toBe(2 * (NECK.open + 40 + MEMBRANE_BAND_HALF))
    expect(least.width).toBe(4 * 40 + 2 * 24 + 2 * NECK.half)
    expect(neckPocket(least, tiny.necks[0]).depth).toBeGreaterThan(40 + CHANNEL_CORNER)
  })

  it('is followed by the outline: in round a rounded corner, down a body’s end, along the channel’s wall', () => {
    const pockets = shape.necks.map((neck) => neckPocket(rect, neck))
    const [low, high] = [450 - NECK.half, 450 + NECK.half]
    const top = leafletPath(900, 260, 0, pockets)
    expect(top).toContain(
      `L ${low - 40} 0 A 40 40 0 0 1 ${low} 40 L ${low} 95 A 7 7 0 0 0 ${low + 7} 102 L ${high - 7} 102 ` +
        `A 7 7 0 0 0 ${high} 95 L ${high} 40 A 40 40 0 0 1 ${high + 40} 0 H 860`,
    )
    // The bottom one the other way, as the outline runs back along the bottom.
    expect(top).toContain(
      `L ${high + 40} 260 A 40 40 0 0 1 ${high} 220 L ${high} 165 A 7 7 0 0 0 ${high - 7} 158 L ${low + 7} 158 ` +
        `A 7 7 0 0 0 ${low} 165 L ${low} 220 A 40 40 0 0 1 ${low - 40} 260 H 40`,
    )
    // Grown outward, it narrows, its mouth's corners as much more rounded as a cell's are and its inner ones square;
    // grown inward, the other way.
    expect(leafletPath(900, 260, 7, pockets)).toContain(
      `L ${low - 40} -7 A 47 47 0 0 1 ${low + 7} 40 L ${low + 7} 95 L ${high - 7} 95 L ${high - 7} 40 ` +
        `A 47 47 0 0 1 ${high + 40} -7`,
    )
    expect(leafletPath(900, 260, -7, pockets)).toContain(
      `A 33 33 0 0 1 ${low - 7} 40 L ${low - 7} 95 A 14 14 0 0 0 ${low + 7} 109 L ${high - 7} 109 ` +
        `A 14 14 0 0 0 ${high + 7} 95`,
    )
    // A fold beside it is drawn as it was.
    const fold = { edge: 'left', at: 130, half: 38, depth: 100 }
    expect(leafletPath(900, 260, 0, [fold])).toContain('V 168 H 62 A 38 38 0 0 0 62 92 H 0')
    expect(leafletPath(900, 260, 0, [...pockets, fold])).toContain('V 168 H 62 A 38 38 0 0 0 62 92 H 0')
  })

  it('lays the bilayer’s strips along the sides to its mouth, down the bodies’ ends and along the channel’s wall', () => {
    const pockets = shape.necks.map((neck) => neckPocket(rect, neck))
    const top = leafletSides(900, 260, pockets).filter((strip) => strip.edge === 'top')
    // In the side's own terms, from past the cell's corner: the side either side of the mouth's corners, each body's
    // end from past its corner to the inner corner, and the channel's wall between the inner corners.
    const [low, high] = [450 - NECK.half - 40, 450 + NECK.half - 40]
    expect(top.map((strip) => strip.transform)).toEqual([
      `translate(40 0) rotate(0) scale(${(low - 40) / 295} 1)`,
      `translate(40 0) rotate(0) translate(${high + 40} 0) scale(${(820 - high - 40) / 295} 1)`,
      `translate(40 0) rotate(0) translate(${low} 40) rotate(90) scale(1 1)`,
      `translate(40 0) rotate(0) translate(${high} 40) rotate(90) scale(1 1)`,
      `translate(40 0) rotate(0) translate(${low + 7} 102) scale(${(high - low - 14) / 135} 1)`,
    ])
    expect(top.map((strip) => strip.length)).toEqual([295, 295, 55, 55, 135])
    // Each straight piece of the outline is drawn once, and no more: the rest is the corners' (see leafletFoldEnds).
    const ends = leafletFoldEnds(900, 260, pockets)
    const stripLength = leafletSides(900, 260, pockets).reduce((total, strip) => {
      const scale = Number(strip.transform.match(/scale\(([\d.]+) 1\)/)[1])
      return total + strip.length * scale
    }, 0)
    const sides = 2 * (900 - 80) + 2 * (260 - 80) - 2 * (2 * 40 + 2 * NECK.half)
    expect(stripLength).toBeCloseTo(sides + 4 * (102 - 40 - 7) + 2 * (2 * NECK.half - 14), 6)
    expect(ends).toHaveLength(8)
  })

  it('rounds its mouth’s corners as a cell’s, and its inner corners the other way, each with its lipids', () => {
    const pockets = shape.necks.map((neck) => neckPocket(rect, neck))
    const [low, high] = [450 - NECK.half - 40, 450 + NECK.half - 40]
    const ends = leafletFoldEnds(900, 260, pockets)
    expect(ends.map((end) => end.key)).toEqual([
      'top-low',
      'top-low-inner',
      'top-high-inner',
      'top-high',
      'bottom-low',
      'bottom-low-inner',
      'bottom-high-inner',
      'bottom-high',
    ])
    expect(ends.slice(0, 4)).toEqual([
      {
        key: 'top-low',
        edge: 'top',
        d: `M ${low - 40} 0 A 40 40 0 0 1 ${low} 40`,
        transform: 'translate(40 0)',
        lipids: cornerLipids(900, 260),
      },
      {
        key: 'top-low-inner',
        edge: 'top',
        d: `M ${low} 95 A 7 7 0 0 0 ${low + 7} 102`,
        transform: 'translate(40 0)',
        lipids: 4,
      },
      {
        key: 'top-high-inner',
        edge: 'top',
        d: `M ${high - 7} 102 A 7 7 0 0 0 ${high} 95`,
        transform: 'translate(40 0)',
        lipids: 4,
      },
      {
        key: 'top-high',
        edge: 'top',
        d: `M ${high} 40 A 40 40 0 0 1 ${high + 40} 0`,
        transform: 'translate(40 0)',
        lipids: cornerLipids(900, 260),
      },
    ])
    expect(ends[4].transform).toBe('translate(860 260) rotate(180)')
    // Its outer heads: the mouth's corners further round, the inner corners' all in one point, so none are drawn.
    const outer = leafletFoldEnds(900, 260, pockets, 7)
    expect(outer[0].d).toBe(`M ${low - 40} -7 A 47 47 0 0 1 ${low + 7} 40`)
    expect(outer[1].d).toBe('')
    expect(leafletFoldEnds(900, 260, pockets, -7)[1].d).toBe(`M ${low - 7} 95 A 14 14 0 0 0 ${low + 7} 109`)
  })

  describe('a row of them, three bodies joined by two channels', () => {
    const long = { x: 0, y: 0, width: 1200, height: 260 }
    const pockets = [0.3, 0.7].flatMap((at) => ['top', 'bottom'].map((edge) => neckPocket(long, { edge, at })))
    /** The outline's commands for the pocket in from a side at a point along it, as leafletPath goes round it. */
    const mouth = (at, edge) => {
      const [low, high] = [at - NECK.half, at + NECK.half]
      return edge === 'top'
        ? `L ${low - 40} 0 A 40 40 0 0 1 ${low} 40 L ${low} 95 A 7 7 0 0 0 ${low + 7} 102 L ${high - 7} 102 ` +
            `A 7 7 0 0 0 ${high} 95 L ${high} 40 A 40 40 0 0 1 ${high + 40} 0`
        : `L ${high + 40} 260 A 40 40 0 0 1 ${high} 220 L ${high} 165 A 7 7 0 0 0 ${high - 7} 158 L ${low + 7} 158 ` +
            `A 7 7 0 0 0 ${low} 165 L ${low} 220 A 40 40 0 0 1 ${low - 40} 260`
    }

    it('is followed by the outline in round every pocket, in the order it meets them', () => {
      const path = leafletPath(1200, 260, 0, pockets)
      expect(path).toContain(`${mouth(360, 'top')} ${mouth(840, 'top')} H 1160`)
      // Back along the bottom, the far one first.
      expect(path).toContain(`${mouth(840, 'bottom')} ${mouth(360, 'bottom')} H 40`)
    })

    it('lays the bilayer along each straight piece once, and rounds each pocket’s corners where it is', () => {
      const stripLength = leafletSides(1200, 260, pockets).reduce((total, strip) => {
        const scale = Number(strip.transform.match(/scale\(([\d.]+) 1\)/)[1])
        return total + strip.length * scale
      }, 0)
      // The sides less each pocket's mouth and its corners; each body's end down to the channel; each channel's wall.
      const sides = 2 * (1200 - 80) + 2 * (260 - 80) - 4 * (2 * 40 + 2 * NECK.half)
      expect(stripLength).toBeCloseTo(sides + 8 * (102 - 40 - 7) + 4 * (2 * NECK.half - 14), 6)
      const ends = leafletFoldEnds(1200, 260, pockets)
      expect(ends).toHaveLength(16)
      expect(new Set(ends.map((end) => end.key)).size).toBe(16)
      const tops = ends.filter((end) => end.key.endsWith('-low') && end.edge === 'top')
      expect(tops.map((end) => [end.key, end.d])).toEqual([
        ['top-low', `M ${360 - NECK.half - 80} 0 A 40 40 0 0 1 ${360 - NECK.half - 40} 40`],
        ['top-1-low', `M ${840 - NECK.half - 80} 0 A 40 40 0 0 1 ${840 - NECK.half - 40} 40`],
      ])
    })
  })

  it('outlines the gap a pocket leaves, and the hole a compartment over it leaves', () => {
    const [top, bottom] = shape.necks.map((neck) => neckPocket(rect, neck))
    const [low, high] = [450 - NECK.half, 450 + NECK.half]
    expect(notchPath(rect, top)).toBe(
      `M ${low - 40} 0 L ${low - 40} 0 A 40 40 0 0 1 ${low} 40 L ${low} 95 A 7 7 0 0 0 ${low + 7} 102 ` +
        `L ${high - 7} 102 A 7 7 0 0 0 ${high} 95 L ${high} 40 A 40 40 0 0 1 ${high + 40} 0 L ${high + 40} 0 Z`,
    )
    // The bottom one is a mirror image of the top one, rounded the other way in its own terms.
    expect(notchPath(rect, bottom)).toContain(`A 40 40 0 0 0 ${low} 220 L ${low} 165 A 7 7 0 0 1 ${low + 7} 158`)
    // Grown into the cell, and as far out: its mouth's corners less rounded, its inner ones more.
    expect(notchPath({ ...rect, x: 10, y: 20 }, top, 10)).toBe(
      `M ${low - 30} 10 L ${low - 30} 30 A 30 30 0 0 1 ${low} 60 L ${low} 115 A 17 17 0 0 0 ${low + 17} 132 ` +
        `L ${high + 3} 132 A 17 17 0 0 0 ${high + 20} 115 L ${high + 20} 60 A 30 30 0 0 1 ${high + 50} 30 ` +
        `L ${high + 50} 10 Z`,
    )
  })
})

// A facet given as a stretch of its side, and a fold at a point along it.
describe('stretches of a side', () => {
  const rect = { x: 0, y: 0, width: 600, height: 300 }
  const shape = {
    facets: [
      { id: 'left-half', label: 'Left half', edge: 'top', from: 0, to: 0.5 },
      { id: 'right-half', label: 'Right half', edge: 'top', from: 0.5, to: 1 },
    ],
  }

  describe('a span along part of its side', () => {
    it('has its slots in its own stretch', () => {
      const [left] = slotPositions(rect, 'left-half', 1, shape)
      const [right] = slotPositions(rect, 'right-half', 1, shape)
      expect(left.x).toBeLessThan(300)
      expect(right.x).toBeGreaterThan(300)
      expect(left.y).toBe(0)
    })

    it('needs its whole side long enough for its row to fit its stretch', () => {
      const narrow = { facets: [{ id: 'tip', label: 'Tip', edge: 'top', from: 0, to: 0.25 }] }
      const whole = { facets: [{ id: 'tip', label: 'Tip', edge: 'top' }] }
      const counts = { tip: 4 }
      expect(fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, counts, narrow).width).toBeGreaterThan(
        fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, counts, whole).width,
      )
    })
  })

  describe('a span along part of a side with a fold', () => {
    const cell = { x: 0, y: 0, width: 680, height: 580 }
    const fold = { id: 't', label: 'T', fold: 'top', at: 0.75 }
    const folded = (spans) => ({ facets: [...spans, fold] })
    const mouth = 0.75 * 680 - FOLD.width / 2 - FOLD.clearance

    it('has its slots where its microdomain is, as the dock’s stretch runs along the side', () => {
      const shape = folded([
        { id: 'md', label: 'MD', edge: 'top', from: 0, to: 0.3 },
        { id: 'rest', label: 'Rest', edge: 'top', from: 0.3, to: 1 },
      ])
      const slots = slotPositions(cell, 'md', 2, shape)
      for (const slot of slots) {
        expect(slot.x).toBeGreaterThan(0)
        expect(slot.x).toBeLessThan(0.3 * 680)
      }
      // The rest runs across the fold's mouth: its slots go in the longer part of it beside the mouth.
      for (const slot of slotPositions(cell, 'rest', 2, shape)) {
        expect(slot.x).toBeGreaterThan(0.3 * 680)
        expect(slot.x).toBeLessThan(mouth)
      }
    })

    it('leaves a whole folded side, and a side with no fold, as they were', () => {
      // One slot, in the middle of the side less the corners and what the fold takes from its far end.
      const reserve = CELL_RADIUS + FOLD.margin + FOLD.width + FOLD.clearance - FACET_INSET
      const [whole] = slotPositions(cell, 'top', 1, folded([{ id: 'top', label: 'Top', edge: 'top', from: 0, to: 1 }]))
      expect(whole.x).toBe((FACET_INSET + 680 - FACET_INSET - reserve) / 2)
      const [half] = slotPositions(rect, 'left-half', 1, shape)
      expect(half.x).toBe(FACET_INSET + (600 - 2 * FACET_INSET) / 4)
    })

    it('needs its side long enough for its row in its own stretch, and the mouth where it runs across it', () => {
      const counts = { md: 3 }
      const narrow = fitCellRect(cell, counts, folded([{ id: 'md', label: 'MD', edge: 'top', from: 0, to: 0.2 }]))
      const wider = fitCellRect(cell, counts, folded([{ id: 'md', label: 'MD', edge: 'top', from: 0, to: 0.4 }]))
      expect(narrow.width).toBeGreaterThan(wider.width)
      const across = fitCellRect(cell, counts, folded([{ id: 'md', label: 'MD', edge: 'top', from: 0.6, to: 1 }]))
      expect(across.width).toBeGreaterThan(wider.width)
    })
  })

  describe('a fold at a point along its side', () => {
    it('dips in there, kept clear of the corners', () => {
      expect(foldPocket(rect, { fold: 'top', at: 0.5 }).at).toBe(300)
      expect(foldPocket(rect, { fold: 'top', at: 0 }).at).toBe(CELL_RADIUS + FOLD.margin + FOLD.width / 2)
      expect(foldPocket(rect, { fold: 'top', at: 1 }).at).toBe(600 - CELL_RADIUS - FOLD.margin - FOLD.width / 2)
    })
  })
})
