/**
 * Lays out the pieces of the physiology view (schema 4): one pure pass, the same every time, from the pieces alone.
 *
 * 1. Sizes, from the inside out: a membrane is as big as its frame says, at least, and grows for the proteins on its
 *    spans and for what stands in its bulk; a compartment standing freely grows for what stands in it.
 * 2. Places, from the outside in: each piece from its parent's corner, by its frame, or in a row where it has none.
 *    What a membrane encloses undocked (its bulk) fills it; a docked compartment is drawn from its docks.
 * 3. Tubes, between their ends: a right-angle path, or a joint where the two ends touch.
 *
 * The places are in the vocabulary the view already draws (see bioFlowNodes): a membrane is a 'cell', a compartment
 * that isn't a bulk a 'region', a tube a 'link'; a process zone is a 'zone', an image an 'image'. Each is keyed by
 * pieceKey(id) and says
 * which piece it is (`piece`) and which site it offers (`site`, a pieceSiteRef, or null).
 */

import { arrange, placeIn } from './arrange.js'
import { boundToPieces, namesFrom } from './bound.js'
import { foldGap, placeDocked, sideGap, wantOutsets } from './docked.js'
import { gapWindows, windowedShape } from './gapWindows.js'
import { pieceSiteRef } from './keys.js'
import {
  areaSkinEntry,
  createLayoutContext,
  facetPath,
  isDocked,
  membraneSkinOf,
  ofKind,
  sitePath,
  widest,
} from './layoutContext.js'
import { placesOf } from './places.js'
import { topologyOf } from './topology.js'

export { PIECES_INSTANCE, pieceKey, pieceSiteRef } from './keys.js'
export { boundToPieces } from './bound.js'

/**
 * The paths of the pieces' sites with a module on them.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {Array<{id: string, data?: Object}>} nodes
 * @returns {Set<string>}
 */
export function occupiedPaths(pieces, nodes) {
  const { occupants } = boundToPieces(pieces, nodes)
  return new Set([...occupants].filter(([, ids]) => ids.length).map(([path]) => path))
}

/**
 * Each piece's name, as it is shown: a compartment's, membrane's or tube's is its module's, the one name the two
 * have; any other piece's, or one with no module yet, is its label.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {Array<{id: string, data?: Object}>} [nodes]
 * @returns {(id: string) => string|undefined} Undefined for a piece there is not.
 */
export const pieceNames = (pieces, nodes = []) => namesFrom(pieces, boundToPieces(pieces, nodes).occupants, nodes)

/**
 * The role of each node bound to a site of the pieces: its site's role (see topologyOf). A node on no site the pieces
 * offer has none.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {Array<{id: string, data?: Object}>} nodes
 * @returns {Map<string, string>} Node id -> its site's role.
 */
export function siteRolesOf(pieces, nodes) {
  const { bound } = boundToPieces(pieces, nodes)
  if (!bound.size) return new Map()
  const roleAt = new Map(topologyOf(pieces).sites.map((site) => [pieceSiteRef(site.path), site.role]))
  return new Map([...bound].map(([id, ref]) => [id, roleAt.get(ref)]))
}

/**
 * Lays the pieces out.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated (see validatePieces).
 * @param {Object} [options]
 * @param {Array<{id: string, data?: Object}>} [options.nodes] - The diagram's nodes: those bound to a site of the
 *   pieces are drawn on it (see boundToPieces).
 * @param {(id: string) => number} [options.widthOf] - How wide a node's name is drawn under its symbol.
 * @returns {{places: Map<string, Object>, rects: Map<string, Object>, sites: Array<Object>}} places: by pieceKey, or
 *   by the node on a piece that takes one module, and the nodes bound to sites (a protein, a process card, a tube's
 *   module, a membrane's); rects: piece id -> where it is drawn (a bulk has its membrane's); sites: every site, as
 *   the drop prompts read them.
 */
export function layoutPieces(pieces, options) {
  const grown = { depths: new Map(), floors: new Map(), outsets: new Map(), gaps: new Map(), folds: new Map() }
  let laid = layoutOnce(pieces, options, grown)
  // A docked compartment too small for what stands in it reaches further from its membrane, or the cell it is
  // against grows until its stretch is long enough, and all is laid out again with that: until everything fits.
  for (let pass = 0; laid.wants && pass < GROW_PASSES; pass++) {
    for (const [id, depth] of laid.wants.depths) grown.depths.set(id, Math.max(grown.depths.get(id) ?? 0, depth))
    for (const [id, floor] of laid.wants.floors) {
      const had = grown.floors.get(id) ?? { width: 0, height: 0 }
      grown.floors.set(id, { width: Math.max(had.width, floor.width), height: Math.max(had.height, floor.height) })
    }
    // What is docked out from a membrane standing in a compartment reaches past it, and the compartment is laid out
    // again to hold that too.
    for (const [id, outset] of laid.wants.outsets) grown.outsets.set(id, widest(grown.outsets.get(id), outset))
    // A cleft too narrow for the process zones in it has the two it lies between pushed that far apart.
    for (const [id, wide] of laid.wants.gaps) grown.gaps.set(id, Math.max(grown.gaps.get(id) ?? 0, wide))
    // One too short along a fold's wall has the fold dip in deeper.
    for (const [id, depth] of laid.wants.folds) grown.folds.set(id, Math.max(grown.folds.get(id) ?? 0, depth))
    laid = layoutOnce(pieces, options, grown)
  }
  const { places, sites } = placesOf(laid.scene)
  return { places, rects: laid.rects, sites }
}

/** How many times a layout is done again for docked compartments still too small for what stands in them. */
const GROW_PASSES = 6

/**
 * Lays the pieces out once (see layoutPieces), with docked compartments as deep and membranes at least as big as
 * `grown` says.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {Object} [options] - As layoutPieces takes.
 * @param {{depths: Map<string, number>, floors: Map<string, {width: number, height: number}>, outsets: Map<string,
 *   {top: number, right: number, bottom: number, left: number}>, gaps: Map<string, number>, folds: Map<string,
 *   number>}} grown - depths: by docked
 *   compartment, how far it reaches at least; floors: by membrane, how big it is at least; outsets: by membrane
 *   standing in a compartment, how far what is docked out from it reaches past each of its sides; gaps: by compartment
 *   drawn as the gap between two that face each other, how far apart they are at least, as it is drawn across; folds:
 *   by fold, how deep it is at least.
 * @returns {{rects: Map, wants: {depths: Map, floors: Map}|null, scene: Object}} wants: what `grown` would need to
 *   say for every docked compartment to fit what stands in it; null where they all do. scene: what placesOf emits
 *   the places and sites from.
 */
function layoutOnce(pieces, options, grown) {
  const ctx = createLayoutContext(pieces, options, grown)
  const { nodes, widthOf, topology, occupants, byId, shown, membranes, bulks, standing, shapeOf } = ctx
  const { rects, cutouts, lumens, clips, bodies, wants } = ctx

  // ── 1. Sizes, from the inside out ─────────────────────────────────────
  arrange(ctx, null, 0)

  // ── 2. Places, from the outside in ────────────────────────────────────
  placeIn(ctx, null, { x: 0, y: 0 })
  // Images on the canvas, each where its frame says: under what overlaps it, neither pushing nor pushed.
  for (const image of ofKind(pieces, 'image')) rects.set(image.id, { ...image.frame })

  // Docked compartments, drawn from their docks: inside ones in from the stretches they are docked to, outside ones
  // out from them.
  // One docked to a membrane that stands in another docked compartment waits for that one to be placed.
  let pending = ofKind(pieces, 'compartment').filter(isDocked)
  for (let pass = 0; pending.length && pass < 4; pass++)
    pending = pending.filter((compartment) => !placeDocked(ctx, compartment))
  wantOutsets(ctx)
  for (const compartment of ofKind(pieces, 'compartment').filter(isDocked)) gapWindows(ctx, compartment)

  const isWanting = wants.depths.size || wants.floors.size || wants.outsets.size || wants.gaps.size || wants.folds.size
  return {
    rects,
    wants: isWanting ? wants : null,
    scene: {
      pieces,
      nodes,
      widthOf,
      topology,
      occupants,
      byId,
      shown,
      ofKind: (kind) => ofKind(pieces, kind),
      membranes,
      bulks,
      isDocked,
      sitePath,
      membraneSkinOf: (membrane) => membraneSkinOf(ctx, membrane),
      areaSkinEntry: (piece) => areaSkinEntry(ctx, piece),
      standing,
      shapeOf,
      facetPath,
      rects,
      cutouts,
      lumens,
      clips,
      bodies,
      foldGap: (compartment) => foldGap(ctx, compartment),
      sideGap: (compartment) => sideGap(ctx, compartment),
      windowedShape: (membraneId) => windowedShape(ctx, membraneId),
    },
  }
}
