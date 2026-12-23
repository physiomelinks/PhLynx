/**
 * The places and sites of the pieces' layout (see layoutPieces), from what its last pass worked out: each piece as
 * the view draws it, the nodes bound to its sites, its grips, and its tubes' paths.
 */

import { cellHint, CARD } from '../layout.js'
import { regionNameBox } from '../nameLayout.js'
import {
  MEMBRANE_BAND_HALF,
  NECK,
  facetSlots,
  foldPocket,
  foldPoint,
  neckPocket,
  proteinPlacement,
} from '../geometry.js'
import { CELL_RADIUS } from '../metrics.js'
import { bottomOf, boxOf, isAcross, middleOf, rightOf, sideLine } from '../rects.js'
import { contextOfPiece } from '../skinContext.js'
import { EXCHANGE_SKIN, resolveSkin } from '../skinRegistry.js'
import { isDefaultZoneLabel, isWithinPiece, zoneHolds } from './constants.js'
import { abuttingDocks, dragModeOf, gapEndsOf, stretchingOf } from './docks.js'
import { PIECES_INSTANCE, gripKey, pieceKey, pieceSiteRef } from './keys.js'
import { OPPOSITE } from './layoutRects.js'
import { dockFormOf, isLumen } from './topology.js'
import {
  BRIDGE_HALF,
  TUBE_ZONE,
  bridgeChannel,
  channelBox,
  clearOfEnds,
  contact,
  pathMiddle,
  routeTube,
  runAt,
  zoneAt,
} from './tubeRoute.js'
import { zoneSlots } from './zoneRow.js'

/** A piece with a frame is resized from its bottom-right corner. */
const FRAME_RESIZE = Object.freeze({ mode: 'frame', position: 'bottom-right' })

/** An image is resized by its frame too, keeping its picture's shape. */
const IMAGE_RESIZE = Object.freeze({ ...FRAME_RESIZE, keepAspect: true })

/** How far above a tube's room its bend grip sits. */
const GRIP_RISE = 10

/** How far in from the lower or right end of a gap between two cells its grip sits. */
const GAP_GRIP_IN = 8

/** How rounded a compartment standing freely is drawn (see BioRegion). */
const REGION_RADIUS = 12

/**
 * The way through a joint, upstream end first: across its room, through its middle, the way its tube runs.
 *
 * @param {Object} zone - The joint's room.
 * @param {boolean} vertical - Whether it runs down.
 * @param {Object} a - The upstream end's rect.
 * @param {Object} b - The downstream end's.
 * @param {boolean} [reverse] - Whether it runs up or left; else as `b`'s middle lies from `a`'s.
 * @returns {Array<{x: number, y: number}>} Its two ends.
 */
function jointWay(zone, vertical, a, b, reverse) {
  const middle = middleOf(zone)
  const axis = vertical ? 'y' : 'x'
  const isBack = reverse ?? middleOf(b)[axis] < middleOf(a)[axis]
  const ends = vertical
    ? [
        { x: middle.x, y: zone.y },
        { x: middle.x, y: bottomOf(zone) },
      ]
    : [
        { x: zone.x, y: middle.y },
        { x: rightOf(zone), y: middle.y },
      ]
  return isBack ? ends.reverse() : ends
}

/**
 * Whether a joint between two compartments side by side or one above the other runs down: its middle is on the top
 * or bottom of the one, not on its left or right.
 *
 * @param {Object} zone - The joint's room.
 * @param {Object} rect - One of the compartments it joins.
 * @returns {boolean}
 */
function runsDown(zone, rect) {
  const { x, y } = middleOf(zone)
  const across = Math.min(Math.abs(x - rect.x), Math.abs(x - rightOf(rect)))
  const down = Math.min(Math.abs(y - rect.y), Math.abs(y - bottomOf(rect)))
  return down < across
}

/**
 * The places and sites of a layout, from the last of its passes (see layoutOnce): what the pass worked out about
 * each piece, as its `scene` holds it, emitted for the view. Nothing here feeds back into the sizes, so it is done
 * once, after the passes have settled them.
 *
 * @param {Object} scene - What layoutOnce returns as `scene`.
 * @returns {{places: Map<string, Object>, sites: Array<Object>}}
 */
export function placesOf(scene) {
  const {
    pieces,
    nodes,
    widthOf,
    topology,
    occupants,
    byId,
    shown,
    ofKind,
    membranes,
    bulks,
    isDocked,
    sitePath,
    membraneSkinOf,
    areaSkinEntry,
    standing,
    shapeOf,
    facetPath,
    rects,
    cutouts,
    lumens,
    clips,
    bodies,
    foldGap,
    sideGap,
    windowedShape,
  } = scene
  // ── The places ────────────────────────────────────────────────────────
  /** How a piece is dragged (see dragModeOf) and resized, as its place says for the view. */
  const handling = (id, resize) => {
    const drag = dragModeOf(pieces, id)
    return { ...(drag && { drag }), ...(resize && { resize }) }
  }
  /**
   * The middle of the far edge of a compartment docked along one side, where its reach grip is: dragged across the
   * side, it sets how far the compartment reaches; dropped on another membrane's side or a fold, it docks it there
   * too (see resolveExtraDock). One docked out from several membrane sides, as a band over cells or a ring round one
   * is, but not a gap between two, has it on the far edge out from its first dock's side, to set its reach only.
   */
  const farEdge = (compartment) => {
    const { docks } = compartment
    const [dock] = docks
    const rect = rects.get(compartment.id)
    if (!dock.side || !rect) return null
    const { spread } = dockFormOf(compartment, byId)
    if (docks.length > 1 && (!spread || foldGap(compartment) || sideGap(compartment))) return null
    const edge = dock.face === 'outside' ? dock.side : OPPOSITE[dock.side]
    const { x, y } = middleOf(rect)
    if (edge === 'top') return { x, y: rect.y }
    if (edge === 'bottom') return { x, y: bottomOf(rect) }
    if (edge === 'left') return { x: rect.x, y }
    return { x: rightOf(rect), y }
  }
  // A piece that takes one module is drawn as that module's node once one is on it; a membrane as its cell, keyed
  // by what is on its bulk.
  const occupantOf = (path) => occupants.get(path)?.[0] ?? null
  const cellKeyOf = (membraneId) => occupantOf(topology.bulkOf(membraneId)) ?? pieceKey(membraneId)
  /** The key of the place a compartment is drawn by: its membrane's cell for a bulk, else its own. */
  const keyOfCompartment = (id) => (bulks.has(id) ? cellKeyOf(bulks.get(id)) : (occupantOf(id) ?? pieceKey(id)))
  const own = { instance: PIECES_INSTANCE }
  const places = new Map()
  const sites = []
  /** The zones within a compartment, which what is placed in it (its name, its hint) keeps clear of. */
  const zonesIn = (compartmentId) =>
    (standing.get(compartmentId) ?? []).filter(isWithinPiece).map((piece) => ({ rect: rects.get(piece.id) }))
  /** A site, as dropSites reads it, grouped with the rest of the piece it is drawn by. */
  const nameOfNode = new Map(nodes.map((node) => [node.id, node.data?.name]))
  const offer = (path, role, kind, label, group, extra) => {
    const ref = pieceSiteRef(path)
    const members = occupants.get(path) ?? []
    sites.push({
      ref,
      instance: PIECES_INSTANCE,
      path,
      role,
      kind,
      // A compartment, membrane or tube is its module, and goes by its name.
      label: (kind === 'single' && members[0] && nameOfNode.get(members[0])) || label,
      group,
      occupant: kind === 'single' ? (members[0] ?? null) : null,
      ...(kind === 'slots' && { occupants: members }),
      ...extra,
    })
  }

  for (const membrane of membranes) {
    const rect = rects.get(membrane.id)
    if (!rect) continue
    const bulkId = topology.bulkOf(membrane.id)
    const bulk = bulkId && byId.get(bulkId)
    const shape = windowedShape(membrane.id)
    const key = cellKeyOf(membrane.id)
    // Each fold in the membrane's own coordinates, in the colour of what fills it.
    const folds = ofKind('fold')
      .filter((fold) => fold.membrane === membrane.id)
      .map((fold) => {
        const facet = shape.facets.find((each) => each.id === fold.id)
        const lumen = topology.foldLumen(fold.id).map((id) => byId.get(id))[0]
        return { facetId: fold.id, label: fold.label, ...foldPocket(rect, facet), tone: lumen?.tone ?? null }
      })
    // Each of a neck's two flat pockets, the gap between the bodies either side of its channel, in the colour of what
    // lies outside it.
    const necks = (shape.necks ?? []).map((neck) => {
      const [outside] = topology.outsideAtSide(membrane.id, neck.edge, neck.at).map((id) => byId.get(id))
      return { ...neckPocket(rect, neck), tone: outside?.tone ?? null }
    })
    const within = (standing.get(bulkId) ?? [])
      .filter((piece) => !isWithinPiece(piece))
      .map((piece) => ({ rect: rects.get(piece.id) }))
    const membraneNode = membrane.site === false ? null : occupantOf(membrane.id)
    places.set(key, {
      kind: 'cell',
      ...own,
      ...handling(membrane.id, FRAME_RESIZE),
      piece: membrane.id,
      path: membrane.id,
      bulk: bulkId ?? null,
      rect,
      shape,
      membrane: membraneNode,
      membraneSite: sitePath(membrane),
      site: bulk ? sitePath(bulk) : null,
      empty: !(bulkId && occupantOf(bulkId)),
      label: shown(bulk?.id ?? membrane.id),
      tone: null,
      ...(membrane.parent && { parent: keyOfCompartment(membrane.parent) }),
      membraneSkin: membraneSkinOf(membrane),
      // Its inside's skin: a cell with no bulk, its inside all docked compartments, has none of its own.
      ...areaSkinEntry(bulk),
      hintAt: membrane.parent
        ? { x: rect.width / 2, y: rect.height / 2 + 10 }
        : cellHint(rect, [...zonesIn(bulkId), ...within]),
      // A span along part of its side is named out from its own middle.
      facetLabels: topology
        .spansOf(membrane.id)
        .filter((span) => span.site !== false)
        .map((span) => {
          const middle = proteinPlacement(rect, span.id, 0, 1, shape)
          if (span.from === 0 && span.to === 1) {
            // One facing a gap over only some of its side is named beside the gap, where its proteins stand.
            const own = shape.facets.find((facet) => facet.id === span.id)
            const along = isAcross(span.side) ? middle.x - rect.x : middle.y - rect.y
            return { facetId: span.id, label: span.label, edge: span.side, ...(own?.window && { along }) }
          }
          return {
            facetId: span.id,
            label: span.label,
            edge: middle.outward,
            at: { x: middle.x - rect.x, y: middle.y - rect.y },
          }
        }),
      ...(folds.length && { folds }),
      ...(necks.length && { necks }),
      zones: zonesIn(bulkId),
    })
    if (bulk && bulk.site !== false) offer(bulkId, 'cytosol', 'single', bulk.label, key, { key, rect })
    // Its band is its module's node; a membrane is never without one but for the moment it is made.
    if (membraneNode) places.set(membraneNode, { kind: 'membrane', cell: key, ...own, site: pieceSiteRef(membrane.id) })
    if (membrane.site !== false) offer(membrane.id, 'membrane', 'single', membrane.label, key, { key, rect })

    // The proteins on each span and fold, in slot order, and the slots a drop can take.
    for (const facet of shape.facets) {
      const path = facetPath(membrane.id, facet)
      const span = facet.fold ? null : topology.span(path)
      if ((span ?? byId.get(facet.id)).site === false) continue
      const members = occupants.get(path) ?? []
      const widths = members.map(widthOf)
      const name = facet.annotation?.facet ?? facet.id
      members.forEach((id, order) => {
        const placement = proteinPlacement(rect, facet.id, order, members.length, shape, widths)
        places.set(id, {
          kind: 'protein',
          cell: key,
          facet: name,
          part: facet.id,
          order,
          ...placement,
          ...own,
          site: pieceSiteRef(path),
        })
      })
      const slots = facetSlots(rect, facet.id, members.length, shape, { widths })
      offer(path, 'membraneProtein', 'slots', facet.label, key, {
        cell: key,
        facet: facet.id,
        slots,
        widths,
        cellRect: rect,
        shape,
      })
    }
  }

  for (const compartment of ofKind('compartment')) {
    if (bulks.has(compartment.id)) continue
    const rect = rects.get(compartment.id)
    if (!rect) continue
    // Inside a membrane or fold on any of its docks, whatever order they were made in, as a cleft is.
    const innerDock = isDocked(compartment) && compartment.docks.find((dock) => dock.face === 'inside')
    const inner = !!innerDock
    const host = inner && byId.get(innerDock.on)
    const hostMembrane = host && (host.kind === 'fold' ? host.membrane : host.id)
    // A fold's lumen is drawn over its cell, between the fold's walls, under its membrane and proteins.
    const lumen = isLumen(compartment, byId) && lumens.get(compartment.id)
    const key = keyOfCompartment(compartment.id)
    places.set(key, {
      kind: 'region',
      ...own,
      ...handling(compartment.id, isDocked(compartment) ? null : FRAME_RESIZE),
      piece: compartment.id,
      path: compartment.id,
      side: null,
      adjacent: null,
      rect,
      site: sitePath(compartment),
      empty: !occupantOf(compartment.id),
      tone: compartment.tone,
      form: inner ? 'inner' : lumen ? 'lumen' : isDocked(compartment) ? 'band' : 'free',
      // What it is drawn within: the cell it is docked inside, or whose fold it fills, else the compartment it stands
      // in.
      ...(inner
        ? { parent: cellKeyOf(hostMembrane) }
        : lumen
          ? { parent: cellKeyOf(byId.get(compartment.docks[0].on).membrane), lumen }
          : compartment.parent && { parent: keyOfCompartment(compartment.parent) }),
      // Named along the side it lies against; one round a membrane, or on more than two sides, in its own corner.
      ...(isDocked(compartment) &&
        !lumen &&
        new Set(compartment.docks.map((dock) => dock.side)).size <= 2 && {
          edge: compartment.docks.find((dock) => dock.side)?.side ?? 'top',
        }),
      ...(cutouts.has(compartment.id) && { cutouts: cutouts.get(compartment.id) }),
      ...(bodies.has(compartment.id) && { body: bodies.get(compartment.id) }),
      ...(clips.has(compartment.id) && { clip: clips.get(compartment.id) }),
      ...areaSkinEntry(compartment),
      ...(compartment.style === 'vessel' && { shape: 'tube' }),
      label: shown(compartment.id),
    })
    // One within a membrane is told from the cell round it by being the smaller (see nearestSite).
    if (compartment.site !== false) {
      offer(compartment.id, 'region', 'single', compartment.label, key, {
        key,
        rect,
        ...(inner && { inner: true }),
        ...(lumen && { lumen: true }),
      })
    }
  }

  for (const zone of ofKind('zone')) {
    const rect = rects.get(zone.id)
    if (!rect) continue
    const host = keyOfCompartment(zone.compartment)
    const members = occupants.get(zone.id) ?? []
    places.set(pieceKey(zone.id), {
      kind: 'zone',
      ...own,
      ...handling(zone.id, FRAME_RESIZE),
      piece: zone.id,
      path: zone.id,
      compartment: zone.compartment,
      cell: host,
      rect,
      site: sitePath(zone),
      empty: !members.length,
      // Named by someone, so its name says what its processes share, not just what it is.
      named: !isDefaultZoneLabel(zone.label),
      label: zone.label,
      holds: zoneHolds(zone),
    })
    // Its processes in a row along its top, each drawn as its symbol with its name under it, as a protein is.
    const row = zoneSlots(rect, members.map(widthOf))
    members.forEach((id, order) => {
      places.set(id, {
        kind: 'cytosolic',
        symbol: true,
        cell: host,
        order,
        ...row[order],
        ...own,
        site: pieceSiteRef(zone.id),
      })
    })
    if (zone.site === false) continue
    const slots = row.map((slot, order) => ({ ...slot, spare: order === members.length }))
    offer(zone.id, 'cytosolic', 'slots', zone.label, host, { cell: host, process: zone.id, symbol: true, slots, rect })
  }

  // Images: a picture each, drawn by its frame on the canvas, offering no site.
  for (const image of ofKind('image')) {
    const rect = rects.get(image.id)
    if (!rect) continue
    places.set(pieceKey(image.id), {
      kind: 'image',
      ...own,
      ...handling(image.id, IMAGE_RESIZE),
      piece: image.id,
      path: image.id,
      rect,
      site: null,
      image: image.image ?? null,
      opacity: image.opacity ?? 1,
      ...areaSkinEntry(image),
      label: image.label,
    })
  }

  // ── 3. Tubes ──────────────────────────────────────────────────────────
  for (const tube of ofKind('tube')) {
    const [a, b] = tube.ends.map((id) => rects.get(id))
    if (!a || !b) continue
    // A joint stays on the straight of both sides it is on, clear of their rounded corners: a cell's, its membrane's.
    const radii = tube.ends.map((id) => (bulks.has(id) ? CELL_RADIUS : REGION_RADIUS))
    // Across a microdomain's open side, away from the membrane it lies against, short of the microdomain's name.
    const microdomain = tube.ends
      .map((id) => places.get(keyOfCompartment(id)))
      .find((place) => place?.kind === 'region' && place.form === 'inner')
    const touch = contact(a, b, {
      radii,
      size: TUBE_ZONE,
      least: 2 * BRIDGE_HALF,
      keepOut: microdomain ? [regionNameBox(microdomain, microdomain.label ?? '')] : [],
      open: microdomain?.edge && OPPOSITE[microdomain.edge],
    })
    const key = pieceKey(tube.id)
    const node = occupantOf(tube.id)
    const base = {
      kind: 'link',
      ...own,
      piece: tube.id,
      path: tube.id,
      site: sitePath(tube),
      empty: !node,
      flow: tube.flux,
      // The compartments it joins, upstream first, so its module's couplings meet each at its own end.
      ends: [...tube.ends],
      label: shown(tube.id),
      // The skin its joint is drawn with, where it has one (see BioJointSymbol).
      jointSkin: resolveSkin(contextOfPiece(topology, tube.id), tube.skin)?.id ?? null,
    }
    let zone
    let joint = null
    // A bridge that pinches its membrane to a neck is the channel between the two bodies: its room is centred in it,
    // as big as a bridge's between two cells, so its name is below the channel, in the gap between the bodies.
    const neck = topology.necks.find((each) => each.tube === tube.id)
    const necked = neck && rects.get(neck.membrane)
    // A gap junction needs its two membranes to meet: apart, it is drawn broken, its connexons with nothing to dock to.
    let broken = false
    // A flow between compartments apart runs along a conduit: which way its way runs at its room.
    let conduit = null
    // A bridge between two cells apart is an open channel across the gap between their membranes.
    const cells = [...new Set(tube.ends.map((id) => topology.enclosureOf(id)))]
    const channel =
      tube.flux === 'bridge' &&
      !touch &&
      cells.length === 2 &&
      cells.every((id) => id && rects.get(id)) &&
      bridgeChannel(rects.get(cells[0]), rects.get(cells[1]))
    if (necked) {
      const pocket = neckPocket(necked, { edge: neck.sides[0], at: neck.at })
      // Pinched in from the left and right, the cell's two bodies are one above the other, and the bridge runs down.
      const vertical = !isAcross(pocket.edge)
      const centre = vertical
        ? { x: necked.x + necked.width / 2, y: necked.y + pocket.at }
        : { x: necked.x + pocket.at, y: necked.y + necked.height / 2 }
      const size = { width: Math.min(TUBE_ZONE.width, 2 * (NECK.half + MEMBRANE_BAND_HALF)), height: TUBE_ZONE.height }
      zone = zoneAt(centre, vertical ? { width: size.height, height: size.width } : size)
      joint = tube.flux
      places.set(key, {
        ...base,
        rect: zone,
        joint,
        tone: byId.get(tube.ends[0]).tone,
        zone,
        way: jointWay(zone, vertical, a, b),
        ...(vertical && { vertical }),
      })
    } else if (channel) {
      const { from, to, vertical } = channel
      const length = vertical ? to.y - from.y : to.x - from.x
      // Its module is drawn on it, reaching a little into each cell at most, as the lumen does.
      const reach = length + 2 * MEMBRANE_BAND_HALF
      const size = {
        width: Math.max(2 * MEMBRANE_BAND_HALF, Math.min(TUBE_ZONE.width, reach)),
        height: TUBE_ZONE.height,
      }
      zone = zoneAt(
        { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
        vertical ? { width: size.height, height: size.width } : size,
      )
      joint = tube.flux
      const rect = boxOf([zone, channelBox(channel)])
      const way = jointWay(zone, vertical, a, b)
      places.set(key, { ...base, rect, joint, tone: byId.get(tube.ends[0]).tone, zone, way, channel })
    } else if (touch) {
      zone = zoneAt(touch, touch.size)
      // Between a compartment and one inside it, as a microdomain and its cell's inside, an exchange is an arrow the
      // way it goes.
      joint = touch.nested && tube.flux === 'diffusion' ? 'arrow' : tube.flux
      // Drawn as its arrows, not as a diffusion's skin is by default; a skin the user chose still has its say.
      if (joint === 'arrow' && !tube.skin) base.jointSkin = EXCHANGE_SKIN
      places.set(key, {
        ...base,
        rect: zone,
        joint,
        tone: byId.get(tube.ends[0]).tone,
        zone,
        way: touch.nested
          ? jointWay(zone, !!touch.vertical, a, b, !!touch.reverse)
          : jointWay(zone, runsDown(zone, a), a, b),
        // Out from an inner one's top or bottom, it runs down; its way may be up or left.
        ...(touch.vertical && { vertical: true }),
        ...(touch.reverse && { reverse: true }),
        ...(touch.nameAbove && { nameAbove: true }),
      })
    } else {
      const points = routeTube(a, b, tube.bends ?? [])
      // Bent by the user, its room is at its bend; else midway along its way, clear of its ends.
      const centre = tube.bends?.length === 1 ? tube.bends[0] : pathMiddle(points)
      // A flow runs along a conduit, drawn as a stretch of vessel along its way (see BioJointSymbol): its room turned
      // to run down a way that runs down.
      conduit = tube.flux === 'flow' ? runAt(points, centre) : null
      const size = conduit?.vertical ? { width: TUBE_ZONE.height, height: TUBE_ZONE.width } : TUBE_ZONE
      // A conduit's module is its vessel, drawn along its way however short: its room stays on the way, where its
      // name, its bend grip and its couplings' lines are. Any other is moved beside a way too short to hold it.
      const isOnWay = tube.bends?.length === 1 || (conduit && node)
      zone = isOnWay ? zoneAt(centre, size) : clearOfEnds(zoneAt(centre, size), points, [a, b])
      const rect = boxOf([zone, ...points.map((point) => ({ ...point, width: 0, height: 0 }))])
      broken = tube.flux === 'junction'
      places.set(key, {
        ...base,
        rect,
        points,
        zone,
        ...(broken && { broken: true }),
        ...(conduit && { conduit, tone: byId.get(tube.ends[0]).tone }),
      })
      // Grips: one at each end, to join it to another compartment, and one above its room, to bend it.
      const grip = (what, at, extra = {}) =>
        places.set(gripKey(what, tube.id), { kind: 'grip', grip: what, piece: tube.id, ...own, ...at, ...extra })
      grip('start', points[0], { end: 0 })
      grip('end', points.at(-1), { end: 1 })
      grip('bend', { x: zone.x + zone.width / 2, y: zone.y - GRIP_RISE }, { below: zone.height / 2 + GRIP_RISE })
    }
    // The module on it is drawn as a card in the room it leaves, or as its joint (broken, a junction apart), or as
    // the stretch of vessel a conduit is.
    if (node) {
      places.set(node, {
        kind: 'card',
        ...(joint && { joint }),
        ...(broken && { joint: tube.flux, broken: true }),
        ...(conduit && { joint: 'conduit', conduit }),
        jointSkin: base.jointSkin,
        x: zone.x + (zone.width - CARD.width) / 2,
        y: zone.y + (zone.height - CARD.height) / 2,
        ...own,
        site: pieceSiteRef(tube.id),
        link: key,
      })
    }
    if (tube.site !== false) {
      offer(tube.id, 'cytosolic', 'single', tube.label, key, {
        key,
        rect: zone,
        inner: true,
        ...(joint && { joint: true }),
      })
    }
  }

  // A grip at each fold's far end, to move it along its side and change its depth.
  for (const fold of ofKind('fold')) {
    const rect = rects.get(fold.membrane)
    const facet = rect && shapeOf.get(fold.membrane).facets.find((each) => each.id === fold.id)
    if (!facet) continue
    const pocket = foldPocket(rect, facet)
    const end = foldPoint(rect, pocket.edge, pocket.at, pocket.depth)
    places.set(gripKey('fold', fold.id), { kind: 'grip', grip: 'fold', piece: fold.id, ...own, ...end })
  }

  // A grip on the far edge of each compartment docked along one side, to set its reach or dock it somewhere else too;
  // one docked along several only sets its reach.
  for (const compartment of ofKind('compartment').filter(isDocked)) {
    const edge = !bulks.has(compartment.id) && farEdge(compartment)
    if (edge)
      places.set(gripKey('reach', compartment.id), {
        kind: 'grip',
        grip: 'reach',
        piece: compartment.id,
        ...own,
        ...edge,
        ...(compartment.docks.length > 1 && { extra: false }),
      })
  }

  // A grip on the far cell's side of each gap between two cells, to move that cell further from the other or nearer:
  // by the gap's lower or right end, clear of the proteins along the side. Two joined by gap junctions go together.
  for (const compartment of ofKind('compartment').filter(isDocked)) {
    const ends = gapEndsOf(compartment, byId)
    const isJoined = ends && topology.junctionGroupOf(ends.far.on).includes(ends.near.on)
    const gap = ends && !isJoined && sideGap(compartment)
    const far = ends && rects.get(ends.far.on)
    if (!gap || !far) continue
    const [p] = sideLine(far, ends.far.side, 0, 0)
    const at =
      ends.axis === 'x' ? { x: p.x, y: bottomOf(gap) - GAP_GRIP_IN } : { x: rightOf(gap) - GAP_GRIP_IN, y: p.y }
    places.set(gripKey('gap', compartment.id), { kind: 'grip', grip: 'gap', piece: compartment.id, ...own, ...at })
  }

  // A grip at each end of a compartment's stretch of its side, to shorten or lengthen it (see stretchingOf): where its
  // stretch ends along the side, across the middle of it. Where an end carries the next compartment's with it, only
  // the earlier of the two has one there.
  for (const compartment of ofKind('compartment').filter(isDocked)) {
    const stretching = stretchingOf(compartment, byId)
    const rect = stretching && rects.get(compartment.id)
    const host = rect && rects.get(stretching.docks[0].on)
    if (!host) continue
    const [dock] = stretching.docks
    for (const end of stretching.ends) {
      if (end === 'from' && abuttingDocks(pieces, compartment.id, stretching.docks, end).length) continue
      const value = end === 'from' ? (dock.from ?? 0) : (dock.to ?? 1)
      const at = isAcross(dock.side)
        ? { x: host.x + value * host.width, y: rect.y + rect.height / 2 }
        : { x: rect.x + rect.width / 2, y: host.y + value * host.height }
      places.set(gripKey(end, compartment.id), { kind: 'grip', grip: end, piece: compartment.id, ...own, ...at })
    }
  }

  return { places, sites }
}
