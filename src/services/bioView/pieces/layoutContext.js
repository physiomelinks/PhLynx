/**
 * What one pass of the pieces' layout works from (see layoutOnce in layout.js): the context it builds at its start,
 * and the lookups each step reads off it.
 */

import { FOLD, MEMBRANE_BAND_HALF, foldDepthFor, foldPocket, foldPoint } from '../geometry.js'
import { SYMBOL_WIDTH } from '../metrics.js'
import { between, boxOf, isAcross, sideLine } from '../rects.js'
import { withFolds } from '../shape.js'
import { contextOfPiece } from '../skinContext.js'
import { DEFAULT_MEMBRANE_SKIN, resolveSkin } from '../skinRegistry.js'
import { boundToPieces, namesFrom } from './bound.js'
import { INNER_INSET, isWithinPiece } from './constants.js'
import { pieceSiteRef } from './keys.js'
import { dockFormOf, spanPath, topologyOf } from './topology.js'

/** How far a compartment docked inside a membrane reaches unless it says (it starts INNER_INSET in). */
const INNER_DEPTH = 84

/**
 * How far clear of a fold's walls and end what stands in its cell keeps: the membrane's band and the proteins on the
 * walls, which stand half out into the cell.
 */
const FOLD_CLEARANCE = SYMBOL_WIDTH / 2 + MEMBRANE_BAND_HALF

export const NO_OUTSET = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 })

/** The further of two outsets on each side. */
export const widest = (a = NO_OUTSET, b = NO_OUTSET) => ({
  top: Math.max(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
  left: Math.max(a.left, b.left),
})

export const ofKind = (pieces, kind) => pieces.filter((piece) => piece.kind === kind)

export const isDocked = (compartment) => !!compartment.docks?.length

/** How far a compartment docked inside a membrane reaches in from it. */
export const insideDepthOf = ({ grown }, compartment) =>
  Math.max(compartment.depth ?? INNER_DEPTH, grown.depths.get(compartment.id) ?? 0)

/** Where a dock inside a membrane's side puts its compartment, in from the stretch it is docked to. */
export const insideDockBox = (rect, dock, depth) => {
  const [p, q] = sideLine(rect, dock.side, dock.from, dock.to, -INNER_INSET)
  const [r] = sideLine(rect, dock.side, dock.from, dock.from, -INNER_INSET - depth)
  return between(p, { x: isAcross(dock.side) ? q.x : r.x, y: isAcross(dock.side) ? r.y : q.y })
}

export const sitePath = (piece) => (piece.site === false ? null : pieceSiteRef(piece.id))

/** The line skin a membrane is drawn with (see resolveSkin): a lipid bilayer unless chosen otherwise. */
export const membraneSkinOf = ({ topology }, membrane) =>
  resolveSkin(contextOfPiece(topology, membrane.id), membrane.skin)?.id ?? DEFAULT_MEMBRANE_SKIN

/** The area skin a compartment or image is drawn with (see resolveSkin), as a piece's skin is kept; null for none. */
const areaSkinOf = ({ topology }, compartment) => {
  const skin = compartment && resolveSkin(contextOfPiece(topology, compartment.id), compartment.skin)
  if (skin?.renderer !== 'area') return null
  return compartment.skin?.ref === skin.id ? compartment.skin : { ref: skin.id }
}

/** A place's `skin`, where the piece is drawn with an area skin (see areaSkinOf), to spread into the place. */
export const areaSkinEntry = (ctx, piece) => {
  const skin = areaSkinOf(ctx, piece)
  return skin && { skin }
}

/** The path of the site a facet of a membrane's shape offers: a fold's own, or the span's. */
export const facetPath = (membraneId, facet) => (facet.fold ? facet.id : spanPath(membraneId, facet.id))

/**
 * What one pass of the layout works from and works out (see layoutOnce): the pieces, the nodes on their sites and
 * what is read off them, and the maps each step fills in for the later ones to read.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {Object} [options] - As layoutPieces takes.
 * @param {Object} grown - As layoutOnce takes.
 * @returns {Object}
 */
export function createLayoutContext(pieces, { nodes = [], widthOf = () => 0 } = {}, grown) {
  const topology = topologyOf(pieces)
  const { occupants } = boundToPieces(pieces, nodes)
  const byId = new Map(pieces.map((piece) => [piece.id, piece]))
  const membranes = ofKind(pieces, 'membrane')
  const bulks = new Map(membranes.map((membrane) => [topology.bulkOf(membrane.id), membrane.id]))
  bulks.delete(null)
  const isEnclosed = (compartment) => !!topology.enclosureOf(compartment.id)
  /** A compartment that stands by its own frame: neither docked nor filling a membrane. */
  const isFree = (piece) => piece.kind === 'compartment' && !isDocked(piece) && !isEnclosed(piece)

  // What stands in each compartment, or on the canvas (''), by its own frame or in a row: membranes, free
  // compartments and process zones. Images stand apart, on the canvas by their frames (see layoutOnce).
  const standing = new Map()
  const stand = (parent, piece) => standing.set(parent ?? '', [...(standing.get(parent ?? '') ?? []), piece])
  for (const piece of pieces) {
    if (piece.kind === 'membrane' || isFree(piece)) stand(piece.parent, piece)
    if (isWithinPiece(piece)) stand(piece.compartment, piece)
  }

  // Each membrane's shape: its spans along its sides and its folds, as the view's geometry reads a cell's.
  const shapeOf = new Map()
  for (const membrane of membranes) {
    const folds = ofKind(pieces, 'fold').filter((fold) => fold.membrane === membrane.id)
    const facets = [
      ...topology.spansOf(membrane.id).map(({ id, label, side, from, to, group, annotation }) =>
        Object.freeze({
          id,
          label,
          edge: side,
          from,
          to,
          ...(group && { group }),
          ...(annotation && { annotation }),
        }),
      ),
      ...folds.map(({ id, label, side, at, depth }) =>
        Object.freeze({ id, label, fold: side, at, ...(depth && { depth }) }),
      ),
    ]
    // A bridge pinching it to a neck dips a flat pocket in from each of a pair of its opposite sides (see neckPocket).
    const necks = topology.necks
      .filter((neck) => neck.membrane === membrane.id)
      .flatMap(({ sides, at }) => sides.map((edge) => Object.freeze({ edge, at })))
    let shape = Object.freeze({
      facets: Object.freeze(facets),
      processes: Object.freeze([]),
      ...(necks.length && { necks: Object.freeze(necks) }),
    })
    // A fold is as deep as its proteins need, at least, and as a cleft along its wall needs for what is in it.
    shape = withFolds(shape, (facet) => ({
      depth: Math.max(
        facet.depth ?? FOLD.depth,
        foldDepthFor((occupants.get(facet.id) ?? []).length),
        grown.folds.get(facet.id) ?? 0,
      ),
    }))
    shapeOf.set(membrane.id, shape)
  }

  /**
   * The compartments docked inside each membrane, by the membrane: each takes over the part of the cell it is drawn
   * in, whether it holds anything or not.
   */
  const dockedInside = new Map()
  for (const compartment of ofKind(pieces, 'compartment')) {
    const { within } = dockFormOf(compartment, byId)
    if (within) dockedInside.set(within, [...(dockedInside.get(within) ?? []), compartment])
  }

  return {
    pieces,
    nodes,
    widthOf,
    grown,
    topology,
    occupants,
    byId,
    /** Each piece's name as it is shown: its module's, where it has one. */
    shown: namesFrom(pieces, occupants, nodes),
    membranes,
    bulks,
    standing,
    shapeOf,
    dockedInside,
    /** By piece standing in a container: how big it is drawn (see measure). */
    sizes: new Map(),
    /** Where what stands in a compartment goes, from its corner, and how far it reaches. */
    arrangements: new Map(),
    /**
     * By compartment in a ring round a cell: where the cell is from the ring's corner, and whether it runs along its
     * top.
     */
    ringCells: new Map(),
    /** By piece id: where it is drawn. */
    rects: new Map(),
    /** By docked compartment: the holes it leaves in itself over a fold's or a neck's pocket (see pocketHole). */
    cutouts: new Map(),
    /** By a fold's lumen's id (see isLumen): the side its fold dips in from, and how rounded its end is. */
    lumens: new Map(),
    /** By compartment id: the inside of the membrane it is docked within, as a rounded rect in its own coordinates. */
    clips: new Map(),
    /** By compartment id: its body, an end of a bridge that pinches its membrane to a neck (see bodyOf). */
    bodies: new Map(),
    /** What `grown` would need to say for the docked compartments to fit what stands in them (see layoutOnce). */
    wants: { depths: new Map(), floors: new Map(), outsets: new Map(), gaps: new Map(), folds: new Map() },
    /**
     * By membrane, by facet id: where along it the proteins facing a gap compartment stand (see gapWindows), which
     * its shape carries as it is drawn (see windowedShape).
     */
    windows: new Map(),
  }
}

/**
 * What each fold of a membrane keeps clear of what stands in its cell, its walls and end and the proteins on them,
 * from the cell's corner, as big as `size`.
 */
export const foldsIn = ({ shapeOf }, membraneId, size) => {
  const rect = { x: 0, y: 0, width: size.width, height: size.height }
  return shapeOf
    .get(membraneId)
    .facets.filter((facet) => facet.fold)
    .map((facet) => {
      const { edge, at, half, depth } = foldPocket(rect, facet)
      const reach = half + FOLD_CLEARANCE
      return {
        edge,
        box: between(foldPoint(rect, edge, at - reach, 0), foldPoint(rect, edge, at + reach, depth + FOLD_CLEARANCE)),
      }
    })
}

/**
 * What each compartment docked inside a membrane takes of its cell, from the cell's corner, as big as `size`: where
 * it is drawn (see placeDocked), and the side it lies in from.
 */
export const docksIn = (ctx, membraneId, size) => {
  const rect = { x: 0, y: 0, width: size.width, height: size.height }
  return (ctx.dockedInside.get(membraneId) ?? []).map((compartment) => ({
    edge: compartment.docks[0].side,
    box: boxOf(compartment.docks.map((dock) => insideDockBox(rect, dock, insideDepthOf(ctx, compartment)))),
  }))
}

/** The same, as a name looking for a corner reads them (see nameInUpperCorner). */
export const nameDocks = (ctx, membraneId, size) =>
  docksIn(ctx, membraneId, size).map(({ edge, box }) => ({ edge, rect: box }))

/** Proteins per facet of a membrane's shape, and their names' widths. */
export const countsOf = ({ shapeOf, occupants }, membraneId) =>
  Object.fromEntries(
    shapeOf
      .get(membraneId)
      .facets.map((facet) => [facet.id, (occupants.get(facetPath(membraneId, facet)) ?? []).length]),
  )

export const widthsOf = ({ shapeOf, occupants, widthOf }, membraneId) =>
  Object.fromEntries(
    shapeOf
      .get(membraneId)
      .facets.map((facet) => [facet.id, (occupants.get(facetPath(membraneId, facet)) ?? []).map(widthOf)]),
  )
