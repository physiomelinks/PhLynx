/**
 * Which face of a membrane protein each of its handles belongs on: outside the cell, inside it, or in
 * the membrane. A handle is where couplings meet the node, so its face comes from the places of the
 * quantities coupled there: each port's own annotation, else the sidecar's annotation of its first
 * variable.
 */

import { Position } from '@vue-flow/core'
import { OUTWARD } from './rects.js'
import { sideOf } from './sides.js'
import { getHandleId } from '../../utils/handles.js'

/**
 * Works out the face of one of a node's handles from the couplings at it. Given one edge, it is that
 * edge's face: a handle is a connection site that couplings to both sides of the membrane may share.
 *
 * @param {string} nodeId
 * @param {Object} handle - One of the node's data.handles.
 * @param {Array<Object>} edges - The edges to read.
 * @param {Object|null} sidecar - The node's module's parsed sidecar.
 * @returns {'outside'|'inside'|'membrane'|null} null when the couplings don't say, or disagree.
 */
export function handleFace(nodeId, handle, edges, sidecar) {
  const id = getHandleId(handle)
  const locationOf = (variable) => sidecar?.variables?.find((entry) => entry.variable === variable)?.location ?? null
  const votes = new Map()
  for (const edge of edges) {
    const side =
      edge.source === nodeId && edge.sourceHandle === id
        ? 'sourcePort'
        : edge.target === nodeId && edge.targetHandle === id
          ? 'targetPort'
          : null
    if (!side) continue
    for (const coupling of edge.data?.couplings ?? []) {
      const port = coupling[side]
      const face = sideOf(port?.annotation?.location ?? locationOf(port?.variables?.[0]))
      if (face) votes.set(face, (votes.get(face) ?? 0) + 1)
    }
  }
  if (!votes.size) return null
  const [[best, count], next] = [...votes].sort((a, b) => b[1] - a[1])
  return next && next[1] === count ? null : best
}

/**
 * Gives the point on a protein's symbol where a face's couplings start, and which way they leave. The
 * symbol is drawn with the outside up and turned to its facet, so by default its outer and inner edges lie
 * half its height from its centre, and its sides half its width. A symbol skin can anchor a face elsewhere, as a
 * receptor does at its binding cleft.
 *
 * @param {{x: number, y: number, outward: string}} place - The protein's centre and the side facing out.
 * @param {'outside'|'inside'|'membrane'|null} face
 * @param {{width: number, height: number}} size - The symbol, unturned.
 * @param {Object<string, {x: number, y: number}>} [anchors] - The symbol's face points, in its unturned box.
 * @param {number} [offset=0] - How far along the face to move the point, as the unturned box's x runs: so the
 *   point under one of the symbol's arrows, however it is turned.
 * @returns {{point: {x: number, y: number}, direction: {x: number, y: number}}}
 */
export function facePoint(place, face, { width, height }, anchors, offset = 0) {
  const out = OUTWARD[place.outward] ?? OUTWARD[Position.Top]
  const across = { x: -out.y, y: out.x }
  const key = face === 'outside' || face === 'inside' ? face : 'membrane'
  const direction = key === 'outside' ? out : key === 'inside' ? { x: -out.x, y: -out.y } : across
  const anchor = anchors?.[key]
  const moved = (point) => ({ x: point.x + across.x * offset, y: point.y + across.y * offset })
  if (anchor) {
    // The unturned box has the outside up: its x runs across, its y inwards.
    const dx = anchor.x - width / 2
    const dy = anchor.y - height / 2
    return {
      point: moved({ x: place.x + across.x * dx - out.x * dy, y: place.y + across.y * dx - out.y * dy }),
      direction,
    }
  }
  const reach = key === 'membrane' ? width / 2 : height / 2
  return { point: moved({ x: place.x + direction.x * reach, y: place.y + direction.y * reach }), direction }
}

/**
 * Where a module on a tube meets one of the compartments its tube joins: the end of the tube's way on that
 * compartment's side, a joint's as a routed tube's, facing out of the tube. So its couplings there leave its tube,
 * not the middle of its card or joint.
 *
 * @param {Map<string, Object>} layout - The view's places.
 * @param {string} nodeId - The module's.
 * @param {string} compartmentId - The compartment's node, or a membrane's, which counts as its cell.
 * @returns {{point: {x: number, y: number}, direction: {x: number, y: number}, end: 0|1}|null} The point, the way
 *   out of the tube there, and which end it is, upstream first; null for a module on no tube, or a compartment at
 *   neither of its ends.
 */
export function tubeEndPoint(layout, nodeId, compartmentId) {
  const card = layout.get(nodeId)
  const link = card?.kind === 'card' && card.link ? layout.get(card.link) : null
  const way = link?.points ?? link?.way
  if (!link?.ends || !(way?.length >= 2)) return null
  let place = layout.get(compartmentId)
  if (place?.kind === 'membrane') place = layout.get(place.cell)
  const end = place ? link.ends.findIndex((id) => id === place.piece || id === place.bulk) : -1
  if (end < 0) return null
  const [point, next] = end === 0 ? [way[0], way[1]] : [way.at(-1), way.at(-2)]
  const length = Math.hypot(point.x - next.x, point.y - next.y) || 1
  return { point, direction: { x: (point.x - next.x) / length, y: (point.y - next.y) / length }, end }
}
