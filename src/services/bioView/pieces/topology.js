/**
 * How the pieces of the physiology view relate, read from their structure alone, never from where they are drawn:
 * what lies inside and outside each stretch of membrane, what a flux zone is within, what a tube joins, which
 * sites a module can go on, and which sites are neighbours. This is all the meaning code reads of the pieces.
 *
 * Sides are relative ("Russian dolls"): a membrane separates what it encloses (its inside) from the compartment it
 * sits in, or the compartments docked against its outer face (its outside). A stretch of membrane meets on its
 * inside the compartment docked to that stretch's inner face, else the membrane's bulk: the one compartment it
 * encloses that is docked to none of its sides.
 */

import { DEFAULT_FOLD_AT, SIDES, zoneHolds } from './constants.js'
import { isAcross } from '../rects.js'

/** A topology per validated list of pieces, which is frozen and so known by its identity. */
const known = new WeakMap()

/** The path of a stretch of membrane. */
export const spanPath = (membrane, span) => `${membrane}.${span}`

/**
 * The membrane and span a site path names, as spanPath writes it.
 *
 * @param {string} path - A piece's id, or '<membrane>.<span>'.
 * @returns {{id: string, span: string|undefined}} span: undefined for a piece's own path.
 */
export function parseSpanPath(path) {
  const [id, span] = path.split('.')
  return { id, span }
}

/**
 * Whether a dock covers a point along its side; the far end of a side belongs to the dock that reaches it.
 *
 * @param {{from: number, to: number}} dock
 * @param {number} at - 0 to 1 along the side.
 */
const covers = (dock, at) => dock.from <= at && (at < dock.to || (at === 1 && dock.to === 1))

/** Whether two stretches along one side overlap by more than a point. */
const overlaps = (a, b) => a.from < b.to && b.from < a.to

/**
 * The topology of a list of pieces, as model.js validates it. Worked out once per list and kept.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @returns {Object} See the functions it returns.
 */
export function topologyOf(pieces) {
  if (Object.isFrozen(pieces) && known.has(pieces)) return known.get(pieces)
  const topology = buildTopology(pieces)
  if (Object.isFrozen(pieces)) known.set(pieces, topology)
  return topology
}

function buildTopology(pieces) {
  const byId = new Map(pieces.map((piece) => [piece.id, piece]))
  const ofKind = (kind) => pieces.filter((piece) => piece.kind === kind)
  const compartments = ofKind('compartment')
  const membranes = ofKind('membrane')
  const problems = []

  /** Compartment id -> the membrane that encloses it. */
  const enclosedBy = new Map()
  for (const membrane of membranes) for (const id of membrane.encloses) enclosedBy.set(id, membrane.id)

  /** '<on>/<side>/<face>' -> the docks there, each with its compartment. */
  const docks = new Map()
  const dockKey = (on, side, face) => `${on}/${side ?? ''}/${face}`
  for (const compartment of compartments) {
    for (const dock of compartment.docks ?? []) {
      const key = dockKey(dock.on, dock.side, dock.face)
      docks.set(key, [...(docks.get(key) ?? []), { ...dock, compartment: compartment.id }])
    }
  }
  /** The compartments docked to a face of a membrane's side, or of a fold, at a point along it. */
  const occupants = (on, side, face, at) =>
    (docks.get(dockKey(on, side, face)) ?? []).filter((dock) => covers(dock, at)).map((dock) => dock.compartment)

  /** The compartment a membrane or fold belongs to, as the one a fold's membrane is. */
  const membraneOf = (on) => (byId.get(on)?.kind === 'fold' ? byId.get(byId.get(on).membrane) : byId.get(on))

  /**
   * Whether a compartment is within a membrane: enclosed by it, or a subcompartment of one it encloses that no other
   * membrane closes off.
   */
  function isWithin(compartmentId, membraneId) {
    const seen = new Set()
    for (let id = compartmentId; id && !seen.has(id); id = byId.get(id)?.parent) {
      seen.add(id)
      const enclosure = enclosedBy.get(id)
      if (enclosure) return enclosure === membraneId
    }
    return false
  }

  // Each dock is to a face the compartment can reach: the inner face of a membrane it is within, or the outer face
  // of one standing beside it, in the same compartment (or both on the canvas).
  for (const compartment of compartments) {
    for (const dock of compartment.docks ?? []) {
      const membrane = membraneOf(dock.on)
      if (!membrane) continue
      const onWhat = byId.get(dock.on).kind === 'fold' ? `fold "${dock.on}"` : `membrane "${dock.on}"`
      if (dock.face === 'inside' && !isWithin(compartment.id, membrane.id)) {
        problems.push(`Compartment "${compartment.id}" docks to the inside of ${onWhat} but is not within it.`)
      }
      // Out from a fold, in its lumen, it may stand in what is docked out from the side the fold dips in from too.
      const beside = byId.get(dock.on).kind === 'fold' ? lumenParents(pieces, dock.on) : [membrane.parent ?? null]
      if (
        dock.face === 'outside' &&
        (enclosedBy.get(compartment.id) === membrane.id || !beside.includes(compartment.parent ?? null))
      ) {
        problems.push(`Compartment "${compartment.id}" docks to the outside of ${onWhat} but does not stand beside it.`)
      }
    }
  }
  // Only one compartment meets each face of a stretch of membrane.
  for (const [key, list] of docks) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (!overlaps(list[i], list[j])) continue
        const [on, side, face] = key.split('/')
        const where = side ? `the ${side} side of membrane "${on}"` : `fold "${on}"`
        problems.push(
          `Compartments "${list[i].compartment}" and "${list[j].compartment}" both dock to the ${face} of ${where}.`,
        )
      }
    }
  }

  /** Membrane id -> its bulk: the compartment it encloses docked to none of its sides, if there is just one. */
  const bulks = new Map()
  for (const membrane of membranes) {
    const docked = (id) =>
      (byId.get(id).docks ?? []).some((dock) => dock.face === 'inside' && membraneOf(dock.on)?.id === membrane.id)
    const loose = membrane.encloses.filter((id) => !docked(id))
    if (loose.length > 1) {
      problems.push(
        `Membrane "${membrane.id}" encloses ${loose.map((id) => `"${id}"`).join(', ')}, none docked to its sides: dock all but one, so each stretch of it meets one compartment inside.`,
      )
    }
    bulks.set(membrane.id, loose.length === 1 ? loose[0] : null)
  }
  /** Bulk id -> the membrane it fills. */
  const bulkMembranes = new Map([...bulks].filter(([, bulk]) => bulk).map(([membraneId, bulk]) => [bulk, membraneId]))

  /**
   * The cell's or organelle's inside a microdomain lies open to: its parent, where that is a membrane's bulk and no
   * membrane closes the compartment off from it, as an organelle's membrane does its lumen.
   *
   * @param {string} compartmentId
   * @returns {string|null} The bulk; null for any other compartment.
   */
  function microdomainHostOf(compartmentId) {
    const piece = byId.get(compartmentId)
    if (piece?.kind !== 'compartment' || enclosedBy.has(compartmentId) || bulkMembranes.has(compartmentId)) return null
    return bulkMembranes.has(piece.parent) ? piece.parent : null
  }

  /** Membrane id -> its spans, side by side, each with the side it is on and its path. */
  const spans = new Map(
    membranes.map((membrane) => [
      membrane.id,
      SIDES.flatMap((side) =>
        (membrane.sides?.[side] ?? []).map((span) => ({
          ...span,
          side,
          membrane: membrane.id,
          path: spanPath(membrane.id, span.id),
        })),
      ),
    ]),
  )
  const spanByPath = new Map([...spans.values()].flat().map((span) => [span.path, span]))
  const middle = (span) => (span.from + span.to) / 2

  /** What lies inside a membrane's side at a point along it. */
  const insideAt = (membrane, side, at) =>
    occupants(membrane.id, side, 'inside', at)[0] ?? bulks.get(membrane.id) ?? null
  /** What lies outside a membrane's side at a point along it: what is docked there, else the compartment it is in. */
  function outsideAt(membrane, side, at) {
    const docked = occupants(membrane.id, side, 'outside', at)
    return docked.length ? docked : membrane.parent ? [membrane.parent] : []
  }

  for (const span of spanByPath.values()) {
    if (!insideAt(byId.get(span.membrane), span.side, middle(span))) {
      problems.push(
        `The ${span.side} side of membrane "${span.membrane}" meets no compartment inside at "${span.id}": dock one there, or leave it a bulk.`,
      )
    }
  }

  /**
   * The compartment a stretch of membrane, or a fold, meets on its inside.
   *
   * @param {string} path - '<membrane>.<span>', or a fold's id.
   * @returns {string|null}
   */
  function insideOf(path) {
    const span = spanByPath.get(path)
    if (span) return insideAt(byId.get(span.membrane), span.side, middle(span))
    const fold = byId.get(path)
    if (fold?.kind !== 'fold') return null
    // A fold's walls meet what is docked to them, else what lies inside the side where it dips in.
    return occupants(fold.id, undefined, 'inside', 0.5)[0] ?? insideAt(byId.get(fold.membrane), fold.side, fold.at)
  }

  /**
   * The compartments a stretch of membrane, or a fold, meets on its outside. A fold's lumen is what is docked into
   * it, else what lies outside the side it dips in from.
   *
   * @param {string} path - '<membrane>.<span>', or a fold's id.
   * @returns {string[]}
   */
  function outsideOf(path) {
    const span = spanByPath.get(path)
    if (span) return outsideAt(byId.get(span.membrane), span.side, middle(span))
    const fold = byId.get(path)
    if (fold?.kind !== 'fold') return []
    const docked = occupants(fold.id, undefined, 'outside', 0.5)
    return docked.length ? docked : outsideAt(byId.get(fold.membrane), fold.side, fold.at)
  }

  /** How many membranes close a compartment off from the canvas. */
  function compartmentDepth(id) {
    let depth = 0
    const seen = new Set()
    for (let at = id; at && !seen.has(at); at = byId.get(at)?.parent) {
      seen.add(at)
      if (enclosedBy.has(at)) depth++
    }
    return depth
  }

  /**
   * How deep a site lies: for a compartment, the membranes round it; for a membrane, its spans and folds, the depth
   * of the compartment it stands in; for a zone, its compartment's; for a tube, its first end's.
   *
   * @param {string} path
   * @returns {number|null} Null for no such site.
   */
  function depthOf(path) {
    const span = spanByPath.get(path)
    const piece = byId.get(span ? span.membrane : path)
    if (!piece) return null
    switch (piece.kind) {
      case 'compartment':
        return compartmentDepth(piece.id)
      case 'membrane':
        return piece.parent ? compartmentDepth(piece.parent) : 0
      case 'fold':
        return depthOf(piece.membrane)
      case 'zone':
        return compartmentDepth(piece.compartment)
      case 'tube':
        return compartmentDepth(piece.ends[0])
      default:
        return null
    }
  }

  /**
   * The compartments a membrane added round a compartment would enclose: it and every compartment joined to it by
   * tubes, through others, that stands in the same place and is enclosed by no membrane yet.
   *
   * @param {string} compartmentId
   * @returns {string[]} In the order the pieces list them; empty when the compartment is enclosed already.
   */
  function tubeGroupOf(compartmentId) {
    const start = byId.get(compartmentId)
    if (start?.kind !== 'compartment' || enclosedBy.has(compartmentId)) return []
    const joinable = (id) =>
      byId.get(id)?.kind === 'compartment' && byId.get(id).parent === start.parent && !enclosedBy.has(id)
    const group = new Set([compartmentId])
    const tubes = ofKind('tube')
    for (let grew = true; grew;) {
      grew = false
      for (const { ends } of tubes) {
        const [a, b] = ends
        if (group.has(a) !== group.has(b) && joinable(group.has(a) ? b : a)) {
          group.add(group.has(a) ? b : a)
          grew = true
        }
      }
    }
    return compartments.filter((compartment) => group.has(compartment.id)).map((compartment) => compartment.id)
  }

  /**
   * The cells a cell is joined to by gap junctions: the membranes enclosing the other ends of its junction tubes,
   * standing where it stands.
   *
   * @param {string} membraneId
   * @returns {string[]} In the order the tubes list them.
   */
  function junctionNeighbours(membraneId) {
    const membrane = byId.get(membraneId)
    if (membrane?.kind !== 'membrane') return []
    const found = new Set()
    for (const { ends, flux } of ofKind('tube')) {
      if (flux !== 'junction') continue
      const [a, b] = ends.map((id) => enclosedBy.get(id))
      const other = a === membraneId ? b : b === membraneId ? a : null
      if (other && other !== membraneId && byId.get(other)?.parent === membrane.parent) found.add(other)
    }
    return [...found]
  }

  /**
   * The cells held together with a cell by gap junctions, through others: what moves with it.
   *
   * @param {string} membraneId
   * @returns {string[]} It first, then the rest as they are reached; empty for no membrane.
   */
  function junctionGroupOf(membraneId) {
    if (byId.get(membraneId)?.kind !== 'membrane') return []
    const group = [membraneId]
    for (let i = 0; i < group.length; i++) {
      for (const other of junctionNeighbours(group[i])) if (!group.includes(other)) group.push(other)
    }
    return group
  }

  const bulkSet = new Set([...bulks.values()].filter(Boolean))

  /**
   * The sites a module can go on, in the order the pieces list them, each membrane's spans after it.
   *
   * @type {Array<{path: string, role: string, kind: 'single'|'slots', piece: string, span?: string, label: string}>}
   */
  const sites = []
  for (const piece of pieces) {
    const site = (path, role, kind, extra = {}) =>
      sites.push({
        path,
        role,
        kind,
        piece: piece.id,
        label: piece.label,
        ...extra,
      })
    if (piece.kind === 'membrane') {
      if (piece.site !== false) site(piece.id, 'membrane', 'single')
      for (const span of spans.get(piece.id)) {
        if (span.site !== false)
          site(span.path, 'membraneProtein', 'slots', {
            span: span.id,
            label: span.label,
          })
      }
      continue
    }
    if (piece.site === false) continue
    // A membrane's bulk is a cell's or organelle's inside; any other compartment is a region of fluid.
    if (piece.kind === 'compartment') site(piece.id, bulkSet.has(piece.id) ? 'cytosol' : 'region', 'single')
    if (piece.kind === 'fold') site(piece.id, 'membraneProtein', 'slots')
    if (piece.kind === 'zone') site(piece.id, 'cytosolic', 'slots')
    if (piece.kind === 'tube') site(piece.id, 'cytosolic', 'single')
  }
  const offered = new Map(sites.map((site) => [site.path, site]))

  /** The kind of piece a site is: a stretch of membrane is a 'span'. */
  const kindOf = (path) => (spanByPath.has(path) ? 'span' : byId.get(path)?.kind)

  /**
   * The pairs of offered sites that are neighbours: [a, b, how b lies to a, how a lies to b, context], in the shape
   * the connection rules read.
   */
  const pairs = []
  const pair = (a, b, toA, toB, context = {}) => {
    if (a && b && offered.has(a) && offered.has(b)) pairs.push([a, b, toA, toB, context])
  }
  /** Every stretch of membrane and fold, as its path, with the membrane it is of. */
  const walls = []
  for (const membrane of membranes) {
    const context = { membrane: membrane.id }
    // A membrane is joined to every compartment it encloses, bulk or docked to a side, as each meets it.
    for (const id of membrane.encloses) pair(id, membrane.id, 'membrane', 'inside', context)
    const own = [
      ...spans.get(membrane.id).map((span) => span.path),
      ...ofKind('fold')
        .filter((fold) => fold.membrane === membrane.id)
        .map((fold) => fold.id),
    ]
    for (const path of own) {
      walls.push({ path, membrane: membrane.id })
      const inside = insideOf(path)
      // Only what it meets inside: a stretch against a microdomain reaches the cell through it, not past it.
      pair(path, inside, 'inside', 'protein', context)
      pair(path, membrane.id, 'membrane', 'protein', context)
      for (const outside of outsideOf(path)) pair(path, outside, 'outside', 'protein', context)
    }
  }
  // A microdomain is open to the inside it lies within, as a dyadic cleft is to the cytosol.
  for (const compartment of ofKind('compartment')) {
    const host = microdomainHostOf(compartment.id)
    if (host) pair(compartment.id, host, 'around', 'within', { membrane: bulkMembranes.get(host) })
  }
  for (const zone of ofKind('zone')) {
    pair(zone.id, zone.compartment, 'inside', 'process')
    if (zoneHolds(zone) !== 'state') continue
    // A state zone meets the proteins its compartment meets: on the walls whose inner face its compartment is, and on
    // those whose outer face it is, as a fluid outside a cell meets the cell's.
    for (const { path, membrane } of walls) {
      if (insideOf(path) === zone.compartment) pair(path, zone.id, 'inside', 'protein', { membrane })
      if (outsideOf(path).includes(zone.compartment)) pair(path, zone.id, 'outside', 'outerProtein', { membrane })
    }
  }
  // A tube lies along the way from its first end to its second, and so from the membrane of the cell at its first end
  // to that at its second, whose potential an axon carries.
  const membraneOfBulk = new Map([...bulks].filter(([, bulk]) => bulk).map(([membrane, bulk]) => [bulk, membrane]))
  for (const tube of ofKind('tube')) {
    tube.ends.forEach((end, index) => {
      const [toTube, toEnd] = index === 0 ? ['upstream', 'downstream'] : ['downstream', 'upstream']
      const context = { flux: tube.flux, end: index }
      pair(tube.id, end, toTube, toEnd, context)
      pair(tube.id, membraneOfBulk.get(end), toTube, toEnd, context)
    })
  }

  /**
   * Where a bridge pinches a membrane to a neck, as a rod's connecting cilium does: both its ends are docked inside
   * that membrane alone, one up to a point and the other on from it along both of a pair of opposite sides, neither of
   * which a fold dips in from.
   *
   * @returns {{tube: string, membrane: string, sides: string[], at: number}|null}
   */
  function neckOf(tube) {
    const [a, b] = tube.ends.map((id) => byId.get(id))
    if (a?.kind !== 'compartment' || b?.kind !== 'compartment' || a === b) return null
    /** The membrane a compartment is docked inside of on every dock. */
    const within = (compartment) => dockFormOf(compartment, byId).within
    const membraneId = within(a)
    if (!membraneId || within(b) !== membraneId) return null
    const folded = new Set(
      ofKind('fold')
        .filter((fold) => fold.membrane === membraneId)
        .map((fold) => fold.side),
    )
    /** Where along a side one compartment's dock ends and the other's begins. */
    const meetings = (side, first, second) =>
      first.docks.flatMap((x) =>
        second.docks
          .filter((y) => x.side === side && y.side === side && (x.to ?? 1) === (y.from ?? 0))
          .map((y) => y.from ?? 0),
      )
    for (const sides of [
      ['top', 'bottom'],
      ['left', 'right'],
    ]) {
      if (sides.some((side) => folded.has(side))) continue
      for (const [first, second] of [
        [a, b],
        [b, a],
      ]) {
        const [one, two] = sides.map((side) => meetings(side, first, second))
        const at = one.find((each) => each > 0 && each < 1 && two.includes(each))
        if (at !== undefined) return { tube: tube.id, membrane: membraneId, sides, at }
      }
    }
    return null
  }
  /**
   * The necks bridges pinch membranes to (see neckOf): along a membrane, one at most at a point, the first tube's, and
   * all in from the first's pair of sides, so a row of bodies is joined by a channel between each and the next.
   */
  const necks = []
  for (const tube of ofKind('tube')) {
    const neck = tube.flux === 'bridge' && neckOf(tube)
    const clashes = (each) =>
      each.membrane === neck.membrane && (each.at === neck.at || each.sides[0] !== neck.sides[0])
    if (neck && !necks.some(clashes)) necks.push(Object.freeze(neck))
  }

  /**
   * The sites next to a site, which a module put there connects to. The relation holds both ways, so modules put in
   * any order end up joined the same.
   *
   * @param {string} path
   * @returns {Array<{path: string, relation: string, context: {kind: string, membrane?: string, flux?: string,
   *   end?: number}}>} relation: how the neighbour lies to the site ('inside', 'outside', 'membrane', 'protein',
   *   'outerProtein' (a protein a state zone meets on its outer face), 'process', 'around', 'within', 'upstream' or
   *   'downstream'); context.kind: the neighbour's kind of piece; membrane: the membrane the two meet across or in;
   *   flux and end: a tube's, and which of its ends the compartment is.
   */
  function neighbours(path) {
    const found = []
    for (const [a, b, toA, toB, context] of pairs) {
      if (a === path)
        found.push({
          path: b,
          relation: toA,
          context: { kind: kindOf(b), ...context },
        })
      else if (b === path)
        found.push({
          path: a,
          relation: toB,
          context: { kind: kindOf(a), ...context },
        })
    }
    return found
  }

  return {
    /** Why the pieces don't hold together; empty when they do. */
    problems,
    sites,
    /** @param {string} id @returns {Object|undefined} */
    piece: (id) => byId.get(id),
    /** @param {string} membraneId @returns {Array<Object>} Its spans, side by side, top first. */
    spansOf: (membraneId) => spans.get(membraneId) ?? [],
    /** @param {string} path @returns {Object|undefined} The span at '<membrane>.<span>'. */
    span: (path) => spanByPath.get(path),
    insideOf,
    outsideOf,
    /**
     * @param {string} membraneId
     * @param {string} side
     * @param {number} at - 0 to 1 along the side.
     * @returns {string[]} What lies outside the membrane's side there.
     */
    outsideAtSide: (membraneId, side, at) =>
      byId.get(membraneId)?.kind === 'membrane' ? outsideAt(byId.get(membraneId), side, at) : [],
    /** @type {ReadonlyArray<{tube: string, membrane: string, sides: string[], at: number}>} See neckOf. */
    necks: Object.freeze(necks),
    /** @param {string} tubeId @returns {[string, string]|null} The compartments it joins, upstream first. */
    endsOf: (tubeId) => (byId.get(tubeId)?.kind === 'tube' ? [...byId.get(tubeId).ends] : null),
    /** @param {string} foldId @returns {string[]} The lumen of a fold: what lies outside its walls. */
    foldLumen: (foldId) => (byId.get(foldId)?.kind === 'fold' ? outsideOf(foldId) : []),
    /** @param {string} compartmentId @returns {string|null} The membrane that encloses it. */
    enclosureOf: (compartmentId) => enclosedBy.get(compartmentId) ?? null,
    /** @param {string} membraneId @returns {string|null} The compartment filling it that no side is docked to. */
    bulkOf: (membraneId) => bulks.get(membraneId) ?? null,
    microdomainHostOf,
    depthOf,
    tubeGroupOf,
    junctionNeighbours,
    junctionGroupOf,
    neighbours,
  }
}

/**
 * What a docked compartment is drawn as, where that is not a plain band along one side, by what it is docked to: the
 * gap between two that face each other across it (a fold's wall and a membrane's side, or the sides of two membranes),
 * as a cleft is, or a ring round a cell, out from more than one of its sides. The layout draws a gap only where the
 * two do face each other (see layoutPieces).
 *
 * @param {Object} compartment
 * @param {Map<string, Object>} byId - The pieces, by id.
 * @returns {'gap'|'ring'|null}
 */
export function dockShapeOf(compartment, byId) {
  const docks = compartment?.docks ?? []
  const kindOf = (dock) => byId.get(dock.on)?.kind
  if (docks.length === 2) {
    const onFold = docks.find((dock) => kindOf(dock) === 'fold' && dock.face === 'inside')
    const onSide = docks.find((dock) => kindOf(dock) === 'membrane' && dock.side && dock.face === 'outside')
    if (onFold && onSide) return 'gap'
    const [a, b] = docks
    const areSides = docks.every((dock) => kindOf(dock) === 'membrane' && dock.side)
    if (areSides && a.on !== b.on && isAcross(a.side) === isAcross(b.side)) return 'gap'
  }
  const isRing =
    docks.length > 1 &&
    docks.every(
      (dock) => dock.on === docks[0].on && kindOf(dock) === 'membrane' && dock.side && dock.face === 'outside',
    )
  return isRing ? 'ring' : null
}

/**
 * How a docked compartment is docked, read the same way wherever it matters. A validated dock has a side exactly
 * where it is to a membrane (the other kind it can be to is a fold), so a dock with a side is one to a membrane.
 *
 * @param {Object} compartment
 * @param {Map<string, Object>} byId - The pieces, by id.
 * @returns {{shape: 'gap'|'ring'|null, host: string|null, face: 'inside'|'outside'|null, sides: Set<string>,
 *   within: string|null, spread: boolean, band: boolean, whole: boolean}} shape: see dockShapeOf; host: what every
 *   dock is to, where that is one piece; face: the face every dock is on, where that is one; sides: the membrane
 *   sides it is docked to; within: the membrane it is docked inside of on every dock; spread: whether every dock is
 *   out from a membrane's side; band: spread, from one side (of one membrane or of several); whole: whether every
 *   dock runs along its whole side.
 */
export function dockFormOf(compartment, byId) {
  const docks = compartment?.docks ?? []
  const [first] = docks
  const host = first && docks.every((dock) => dock.on === first.on) ? first.on : null
  const face = first && docks.every((dock) => dock.face === first.face) ? first.face : null
  const sides = new Set(docks.map((dock) => dock.side).filter(Boolean))
  const spread = docks.length > 0 && docks.every((dock) => dock.side && dock.face === 'outside')
  return {
    shape: dockShapeOf(compartment, byId),
    host,
    face,
    sides,
    within: host && face === 'inside' && byId.get(host)?.kind === 'membrane' ? host : null,
    spread,
    band: spread && sides.size === 1,
    whole: docks.every((dock) => (dock.from ?? 0) === 0 && (dock.to ?? 1) === 1),
  }
}

/**
 * Whether a compartment is a fold's lumen: its only dock is to the outside of a fold.
 *
 * @param {Object} compartment
 * @param {Map<string, Object>} byId - The pieces, by id.
 * @returns {boolean}
 */
export function isLumen(compartment, byId) {
  const docks = compartment?.docks ?? []
  return docks.length === 1 && docks[0].face === 'outside' && byId.get(docks[0].on)?.kind === 'fold'
}

/**
 * What a compartment docked out from a fold, in its lumen, may stand in: what the fold's membrane stands in, or a
 * compartment docked out from the side the fold dips in from, where it does. Reads pieces raw or validated.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} foldId
 * @returns {Array<string|null>} The compartments' ids, the membrane's first; null for the view.
 */
export function lumenParents(pieces, foldId) {
  const fold = pieces.find((piece) => piece.id === foldId)
  const membrane = fold && pieces.find((piece) => piece.id === fold.membrane)
  if (!membrane) return []
  const at = fold.at ?? DEFAULT_FOLD_AT
  const outside = pieces.filter((piece) =>
    (piece.docks ?? []).some(
      (dock) =>
        dock.on === membrane.id &&
        dock.side === fold.side &&
        dock.face === 'outside' &&
        covers({ from: dock.from ?? 0, to: dock.to ?? 1 }, at),
    ),
  )
  return [membrane.parent ?? null, ...outside.map((piece) => piece.id)]
}
