/**
 * Where the physiological view draws the names it puts in and beside its cells and compartments, so they keep clear
 * of each other and of what else is drawn there: a cell's or compartment's name, an empty cell's hint, the names of
 * a membrane's stretches, and the boxes a protein's symbol and name take.
 */

import { HEAD_OFFSET } from './geometry.js'
import { CELL_RADIUS, FACET_BAND, SYMBOL_HEIGHT, SYMBOL_WIDTH, proteinLabelWidth } from './metrics.js'
import { processSize } from './layout.js'
import { box, grownBy, middleOf, overlapArea } from './rects.js'

/** How far in from a cell's outline its tokens stay: past the bilayer's inner head groups, and a margin. */
export const CELL_INSET = 32

/** Space kept between a token and anything else drawn in its compartment. */
export const CLEARANCE = 6

/** Rough sizes of the names the view draws, so tokens can keep clear of them. */
const TEXT = {
  cell: { char: 8.5, height: 20 },
  hint: { width: 90, height: 16 },
  region: { char: 8.5, height: 20, padding: { x: 12, y: 8 } },
  protein: { height: 16, detailHeight: 12, gap: 4 },
  facet: { char: 6, height: 12, padding: 4 },
}

/**
 * The boxes a membrane protein takes: its symbol, and its name (and what it carries) on the cell's side of it.
 *
 * @param {Object} place - The protein's, from layoutPhysiology.
 * @param {{name?: string, detail?: string}} [label]
 * @returns {[Object, Object]} The symbol's box and the name's.
 */
export function proteinBoxes(place, { name = '', detail = '' } = {}) {
  const sideways = place.outward === 'left' || place.outward === 'right'
  const [w, h] = sideways ? [SYMBOL_HEIGHT, SYMBOL_WIDTH] : [SYMBOL_WIDTH, SYMBOL_HEIGHT]
  const symbol = box(place.x - w / 2, place.y - h / 2, w, h)
  const { height, detailHeight, gap } = TEXT.protein
  const width = proteinLabelWidth(name, detail)
  const tall = height + (detail ? detailHeight : 0)
  const label =
    {
      top: box(place.x - width / 2, symbol.y + h + gap, width, tall),
      bottom: box(place.x - width / 2, symbol.y - gap - tall, width, tall),
      left: box(symbol.x + w + gap, place.y - tall / 2, width, tall),
      right: box(symbol.x - gap - width, place.y - tall / 2, width, tall),
    }[place.outward] ?? box(place.x - width / 2, symbol.y + h + gap, width, tall)
  return [symbol, label]
}

/**
 * The boxes a process in a cell takes: its card, or its symbol with its name under it, as an upright protein's.
 *
 * @param {Object} place - The process's: its x and y are its top-left corner.
 * @param {{name?: string, detail?: string}} [label]
 * @returns {Array<Object>}
 */
export function processBoxes(place, label) {
  const { width, height } = processSize(place)
  if (!place.symbol) return [box(place.x, place.y, width, height)]
  return proteinBoxes({ x: place.x + width / 2, y: place.y + height / 2 }, label)
}

/**
 * How far a membrane protein on one side of a cell reaches into it, from the middle of the membrane: half its
 * symbol, and its name (with what it carries) on the cell's side of it, as proteinBoxes draws them.
 *
 * @param {'top'|'right'|'bottom'|'left'} side
 * @param {number} labelWidth - How wide its name is drawn (see proteinLabelWidth).
 * @returns {number}
 */
export function proteinReach(side, labelWidth) {
  const { height, detailHeight, gap } = TEXT.protein
  return SYMBOL_HEIGHT / 2 + gap + (side === 'left' || side === 'right' ? labelWidth : height + detailHeight)
}

/** How far a cell's name is moved at a time when looking for a clear corner. */
const NAME_STEP = 4

/** How far along a cell, as a share of its width, its name may move from a corner to keep clear. */
const CORNER = 0.3

/** How far in from the membrane its name may move: a little, so it never reads as a protein's name above it. */
const NAME_DROP = 12

/**
 * Where a cell's name is drawn: in its upper-left corner inside the membrane, moved in from it until clear of the
 * proteins (with their names), process zones and cards drawn there; failing that, likewise in its lower-left,
 * and failing both, right in the lower-left. (An empty cell's is centred by BioCell, with its hint.)
 *
 * @param {string} cellId
 * @param {Map<string, Object>} layout - The view's places: layoutPieces', and layoutPhysiology's for modules on no
 *   piece.
 * @param {(id: string) => {name?: string, detail?: string}|undefined} [labelOf] - As for obstaclesOf.
 * @returns {Object|null} Its box, or nothing for a cell with no name.
 */
export function cellNameBox(cellId, layout, labelOf = () => undefined) {
  const place = layout.get(cellId)
  const name = labelOf(cellId)?.name ?? ''
  if (!place || !name) return null
  const { rect } = place
  const others = [...(place.zones ?? []).map((zone) => zone.rect), ...nestedIn(cellId, layout)]
  for (const [id, other] of layout) {
    if (other.cell !== cellId) continue
    if (other.kind === 'protein') others.push(...proteinBoxes(other, labelOf(id)))
    if (other.kind === 'cytosolic') others.push(...processBoxes(other, labelOf(id)))
  }
  const [size, options] = nameFitting('cell', name)
  return nameInCorners(rect, size, others, options, docksWithin(cellId, layout))
}

/** How near a cell's side a compartment docked inside it lies: INNER_INSET, and a little. */
const DOCK_NEAR = 12

/**
 * The compartments docked inside a cell, each with the side it lies in from: its name is drawn in none of them, and
 * looks for its corner past those that take the cell's own (see cornerSpot).
 *
 * @param {string} cellId
 * @param {Map<string, Object>} layout
 * @returns {Array<{edge: string, rect: Object}>}
 */
function docksWithin(cellId, layout) {
  const cell = layout.get(cellId)?.rect
  if (!cell) return []
  const lies = {
    top: (rect) => rect.y - cell.y,
    left: (rect) => rect.x - cell.x,
    bottom: (rect) => cell.y + cell.height - rect.y - rect.height,
    right: (rect) => cell.x + cell.width - rect.x - rect.width,
  }
  return [...layout.values()]
    .filter((other) => other.kind === 'region' && other.form === 'inner' && other.parent === cellId && other.rect)
    .filter((other) => lies[other.edge]?.(other.rect) <= DOCK_NEAR)
    .map((other) => ({ edge: other.edge, rect: other.rect }))
}

/**
 * The size of a cell's or a free compartment's name (with its hint, for an empty compartment), and how it is kept in
 * from the edge, for nameInCorners.
 *
 * @param {'cell'|'region'} kind
 * @param {string} name
 * @param {boolean} [empty]
 * @returns {[{width: number, height: number}, {inset: number, reachY: number}]}
 */
function nameFitting(kind, name, empty = false) {
  if (kind === 'cell') {
    const size = { width: [...name].length * TEXT.cell.char + 8, height: TEXT.cell.height }
    return [size, { inset: CELL_INSET, reachY: NAME_DROP }]
  }
  const { char, height, padding } = TEXT.region
  const width = Math.max([...name].length * char, empty ? TEXT.hint.width : 0) + 2 * padding.x
  const tall = height + (empty ? TEXT.hint.height : 0) + 2 * padding.y
  // The label's own padding keeps the name in from the edge.
  return [
    { width, height: tall },
    { inset: 0, reachY: tall },
  ]
}

/**
 * Where a cell's or free compartment's name is drawn in its upper-left corner, clear of what else is drawn there (see
 * nameInCorners), for what stands in it to make room for; nothing where it finds no room there.
 *
 * @param {'cell'|'region'} kind
 * @param {Object} rect - The cell or compartment.
 * @param {string} name
 * @param {Array<Object>} others - What else is drawn in it.
 * @param {boolean} [empty] - A compartment's: whether its hint is drawn with its name.
 * @param {Array<{edge: string, rect: Object}>} [docks] - The compartments docked inside it (see cornerSpot).
 * @returns {Object|null} Its box.
 */
export function nameInUpperCorner(kind, rect, name, others, empty = false, docks = []) {
  if (!name) return null
  const [size, options] = nameFitting(kind, name, empty)
  return cornerSpot(rect, size, others, options, { lower: false, docks })
}

/**
 * Whether a cell's or free compartment's name finds a clear corner (see nameInCorners), so it needs no room made for it.
 *
 * @param {'cell'|'region'} kind
 * @param {Object} rect - The cell or compartment.
 * @param {string} name
 * @param {Array<Object>} others - What is drawn in it.
 * @param {boolean} [empty] - A compartment's: whether its hint is drawn with its name.
 * @param {Array<{edge: string, rect: Object}>} [docks] - The compartments docked inside it (see cornerSpot).
 * @returns {boolean}
 */
export function nameFits(kind, rect, name, others, empty = false, docks = []) {
  if (!name) return true
  const [size, options] = nameFitting(kind, name, empty)
  return !!cornerSpot(rect, size, others, options, { docks })
}

/**
 * The boxes of what is drawn within a cell or compartment: the compartments and organelles nested in it, with room
 * for an organelle's bilayer.
 *
 * @param {string} id
 * @param {Map<string, Object>} layout
 * @returns {Array<Object>}
 */
export function nestedIn(id, layout) {
  return [...layout.values()]
    .filter((other) => other.parent === id && other.rect)
    .map((other) => (other.kind === 'cell' ? grownBy(other.rect, HEAD_OFFSET + 4) : other.rect))
}

/**
 * Where a name goes in a cell or compartment: in its upper-left corner, moved in from it until clear of what else is
 * drawn there; failing that, likewise in its lower-left, and failing both, right in the lower-left.
 *
 * @param {Object} rect - The cell or compartment.
 * @param {{width: number, height: number}} size - The name's.
 * @param {Array<Object>} others - What to keep clear of.
 * @param {{inset: number, reachY: number}} options - How far in from the edge it goes, and how far further down (or
 *   up) it may move.
 * @param {Array<{edge: string, rect: Object}>} [docks] - The compartments docked inside it (see cornerSpot).
 * @returns {Object} Its box.
 */
function nameInCorners(rect, size, others, options, docks = []) {
  const { inset } = options
  return (
    cornerSpot(rect, size, others, options, { docks }) ??
    box(rect.x + inset, rect.y + rect.height - inset - size.height, size.width, size.height)
  )
}

/**
 * As nameInCorners, but nothing where neither corner is clear.
 *
 * A compartment docked inside a cell takes over that part of it, so the cell's name is never drawn in one: where one
 * takes a corner, the corner the name looks from is that of what is left, past the docked compartment's far edge
 * (right of one in from the left, below one in from the top, above one in from the bottom).
 */
function cornerSpot(rect, { width, height }, others, { inset, reachY }, { lower = true, docks = [] } = {}) {
  const [left, top] = [rect.x + inset, rect.y + inset]
  const bottom = rect.y + rect.height - inset - height
  // The name stays in a corner or tries the next.
  const reachX = rect.width * CORNER - inset
  const all = docks.length ? [...others, ...docks.map((dock) => dock.rect)] : others
  const clear = (candidate) => all.every((other) => !overlapArea(grownBy(candidate, CLEARANCE / 2), other))
  const steps = (reach) => Array.from({ length: Math.max(0, Math.floor(reach / NAME_STEP)) + 1 }, (_, i) => i)
  /** The corner of what the docked compartments leave of the cell; nothing where they leave none. */
  const cornerPast = (y0, way) => {
    let at = { x: left, y: y0 }
    for (let round = 0; round <= docks.length; round++) {
      const dock = docks.find((each) => overlapArea(grownBy(box(at.x, at.y, width, height), CLEARANCE / 2), each.rect))
      if (!dock) break
      const { edge, rect: taken } = dock
      if (edge === 'left') at = { ...at, x: taken.x + taken.width + CLEARANCE }
      else if (edge === 'top' && way > 0) at = { ...at, y: taken.y + taken.height + CLEARANCE }
      else if (edge === 'bottom' && way < 0) at = { ...at, y: taken.y - CLEARANCE - height }
      else return null
    }
    const isInside = at.x < rect.x + rect.width && at.y >= rect.y && at.y + height <= rect.y + rect.height
    return isInside ? at : null
  }
  // Nearest the corner first, moving in from it down (or up) and across.
  const inCorner = (y0, way) => {
    const from = docks.length ? cornerPast(y0, way) : { x: left, y: y0 }
    if (!from) return undefined
    const spots = steps(reachY).flatMap((i) => steps(reachX).map((j) => ({ i, j })))
    spots.sort((a, b) => a.i + a.j - (b.i + b.j) || a.i - b.i)
    return spots.map(({ i, j }) => box(from.x + j * NAME_STEP, from.y + way * i * NAME_STEP, width, height)).find(clear)
  }
  return inCorner(top, 1) ?? (lower ? inCorner(bottom, -1) : null) ?? null
}

/**
 * Where a compartment standing freely draws its name (and, while empty, its hint), when compartments are nested in
 * it or process zones are within it: in a corner clear of them (see nameInCorners). Otherwise, and for a compartment
 * along a cell, BioRegion puts it by its own rules.
 *
 * @param {string} regionId
 * @param {Map<string, Object>} layout
 * @param {(id: string) => {name?: string}|undefined} [labelOf]
 * @returns {Object|null} The label's box, its padding included, or nothing where BioRegion places it.
 */
export function regionNameAt(regionId, layout, labelOf = () => undefined) {
  const place = layout.get(regionId)
  if (place?.kind !== 'region' || place.form !== 'free' || place.edge) return null
  // What is nested in it, and the process zones within it.
  const nested = [
    ...nestedIn(regionId, layout),
    ...[...layout.values()]
      .filter((other) => other.kind === 'zone' && other.cell === regionId)
      .map((zone) => zone.rect),
  ]
  if (!nested.length) return null
  const name = labelOf(regionId)?.name ?? place.label ?? ''
  const [size, options] = nameFitting('region', name, place.empty)
  return nameInCorners(place.rect, size, nested, options)
}

/** How far an empty cell's name and hint are moved at a time when looking for somewhere clear. */
const HINT_STEP = 8

/**
 * Where an empty cell's name and its "Drop a module" hint are drawn: where cellHint puts them, or, if
 * that would cover a protein or its name (with what it carries), the nearest clear spot between the cell's process
 * areas and its facets' bands, so a drop on the hint still goes to the cell itself.
 *
 * @param {string} cellId
 * @param {Map<string, Object>} layout - The view's places: layoutPieces', and layoutPhysiology's for modules on no
 *   piece.
 * @param {(id: string) => {name?: string, detail?: string}|undefined} [labelOf] - As for obstaclesOf.
 * @returns {{x: number, y: number}|null} Their centre, in the cell's own coordinates, or nothing for a cell with no
 *   hint.
 */
export function cellHintAt(cellId, layout, labelOf = () => undefined) {
  const place = layout.get(cellId)
  if (!place?.hintAt) return null
  const { rect, hintAt } = place
  const name = labelOf(cellId)?.name ?? ''
  const width = Math.max([...name].length * TEXT.cell.char, TEXT.hint.width) + 8
  const height = TEXT.cell.height + TEXT.hint.height
  const others = nestedIn(cellId, layout)
  for (const [id, other] of layout) {
    if (other.cell === cellId && other.kind === 'protein') others.push(...proteinBoxes(other, labelOf(id)))
  }
  const at = ({ x, y }) => box(rect.x + x - width / 2, rect.y + y - height / 2, width, height)
  const clear = (centre) => others.every((other) => !overlapArea(grownBy(at(centre), CLEARANCE / 2), other))
  if (clear(hintAt)) return hintAt
  // Between the process areas and the bottom facet's band, and clear of the side facets' bands.
  const top = Math.max(FACET_BAND, ...(place.zones ?? []).map((zone) => zone.rect.y + zone.rect.height - rect.y))
  const span = (low, high) => {
    const count = Math.max(0, Math.floor((high - low) / HINT_STEP))
    return Array.from({ length: count + 1 }, (_, i) => low + i * HINT_STEP)
  }
  const xs = span(FACET_BAND + width / 2, rect.width - FACET_BAND - width / 2)
  const ys = span(top + height / 2, rect.height - FACET_BAND - height / 2)
  const distance = ({ x, y }) => Math.hypot(x - hintAt.x, y - hintAt.y)
  const spots = ys.flatMap((y) => xs.map((x) => ({ x, y }))).sort((a, b) => distance(a) - distance(b))
  return spots.find(clear) ?? hintAt
}

/**
 * How far out from a cell's outline a facet's name sits: past the bilayer's outer head groups, on the outside,
 * where only the outer half of a protein's symbol reaches and its name never does.
 */
export const FACET_LABEL_OFFSET = 14

/** How far a facet's name is moved along its edge at a time when looking for somewhere clear. */
const FACET_LABEL_STEP = 4

/**
 * Where a cell's facets are named: each just outside its edge, beside the membrane. A name starts in the
 * middle of its edge and moves along it, either way and past its corners if need be, to the nearest spot clear of
 * the proteins' symbols (any cell's), the facets named before it, the other cells and the regions' names; failing
 * that, clear of this cell's proteins and facet names only; failing both, in the middle.
 *
 * @param {string} cellId
 * @param {Map<string, Object>} layout - The view's places: layoutPieces', and layoutPhysiology's for modules on no
 *   piece.
 * @param {(id: string) => {name?: string, detail?: string}|undefined} [labelOf] - As for obstaclesOf.
 * @returns {Array<{facetId: string, label: string, edge: string, x: number, y: number, width: number,
 *   height: number}>} Each name's box, in the cell's own coordinates, in the order of the cell's facetLabels.
 */
export function facetLabelBoxes(cellId, layout, labelOf = () => undefined) {
  const place = layout.get(cellId)
  if (!place?.facetLabels?.length) return []
  const { rect } = place
  const own = []
  const others = []
  for (const [id, other] of layout) {
    if (other.kind === 'protein') (other.cell === cellId ? own : others).push(proteinBoxes(other, labelOf(id))[0])
    if (other.kind === 'cell' && id !== cellId) others.push(grownBy(other.rect, HEAD_OFFSET + 4))
    const name = other.kind === 'region' && labelOf(id)?.name
    if (name) others.push(regionNameBox(other, name, regionNameAt(id, layout, labelOf)))
  }
  const { char, height, padding } = TEXT.facet
  return place.facetLabels.map((facet) => {
    const length = [...(facet.label ?? '')].length * char + padding
    const sideways = facet.edge === 'left' || facet.edge === 'right'
    const [w, h] = sideways ? [height, length] : [length, height]
    // By the stretch of membrane a skin draws for it: out from the stretch's middle, clear of a protein there.
    if (facet.at) {
      const out = SYMBOL_HEIGHT / 2 + FACET_LABEL_OFFSET
      const corner = {
        top: { x: facet.at.x - w / 2, y: facet.at.y - out - h },
        bottom: { x: facet.at.x - w / 2, y: facet.at.y + out },
        left: { x: facet.at.x - out - w, y: facet.at.y - h / 2 },
        right: { x: facet.at.x + out, y: facet.at.y - h / 2 },
      }[facet.edge]
      own.push(box(rect.x + corner.x, rect.y + corner.y, w, h))
      return { ...facet, ...corner, width: w, height: h }
    }
    const run = sideways ? rect.height : rect.width
    // The name's start along its edge, from the cell's corner.
    const at = (along) => {
      const x = { left: -FACET_LABEL_OFFSET - w, right: rect.width + FACET_LABEL_OFFSET }[facet.edge] ?? along
      const y = { top: -FACET_LABEL_OFFSET - h, bottom: rect.height + FACET_LABEL_OFFSET }[facet.edge] ?? along
      return box(rect.x + x, rect.y + y, w, h)
    }
    // From the middle of its edge, or of the stretch of it the layout names it by (`along`), as one facing a gap is.
    const middle = (Number.isFinite(facet.along) ? 2 * facet.along - length : run - length) / 2
    // Past the rounded corners if need be: the outline curves away from it there.
    const [low, high] = [Math.min(-CELL_RADIUS, middle), Math.max(run - length + CELL_RADIUS, middle)]
    const spots = [middle]
    for (let step = FACET_LABEL_STEP; middle - step >= low || middle + step <= high; step += FACET_LABEL_STEP) {
      if (middle - step >= low) spots.push(middle - step)
      if (middle + step <= high) spots.push(middle + step)
    }
    const clearOf = (boxes) => (along) => boxes.every((other) => !overlapArea(grownBy(at(along), CLEARANCE / 2), other))
    const along = spots.find(clearOf([...own, ...others])) ?? spots.find(clearOf(own)) ?? middle
    const found = at(along)
    own.push(found)
    return { ...facet, x: found.x - rect.x, y: found.y - rect.y, width: w, height: h }
  })
}

/**
 * Where a region's name is drawn, as BioRegion puts it.
 *
 * @param {Object} place - The region's.
 * @param {string} name
 * @param {Object|null} [at] - Where regionNameAt put it, if it did.
 * @returns {Object}
 */
export function regionNameBox(place, name, at = null) {
  if (at) return at
  const { rect } = place
  const { char, height, padding } = TEXT.region
  const length = [...name].length * char
  const { edge } = place
  if (edge === 'left' || edge === 'right') {
    const middle = middleOf(rect)
    return box(middle.x - height / 2, middle.y - length / 2, height, length)
  }
  const [width, tall] = [length + 2 * padding.x, height + 2 * padding.y]
  if (edge) return box(rect.x, rect.y + rect.height / 2 - tall / 2, width, tall)
  return box(rect.x, rect.y, width, tall)
}
