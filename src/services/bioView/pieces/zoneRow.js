/** The row a process zone's symbols stand in, with their names under them, in the pieces' layout. */

import { CELL_RADIUS, SYMBOL_WIDTH, LABEL_GAP } from '../metrics.js'

/** How far down a process zone its row starts: below its name, in its top-left corner, as a compartment's contents are. */
const ZONE_ROW_TOP = 18

/** Room along a process zone's row for a symbol with its name under it, a spare place's as a short name's. */
const zoneRoom = (width) => Math.max(SYMBOL_WIDTH, width) + LABEL_GAP

/** How long a process zone's row is, for the names of its processes and a spare place past them. */
export const zoneLength = (widths) => [...widths, 0].reduce((sum, width) => sum + zoneRoom(width), 0)

/**
 * Where the symbols in a process zone's row go, with a spare place past them: their top-lefts, in from the zone's
 * corner, each centred in the room its name takes under it.
 *
 * @param {{x: number, y: number}} zone
 * @param {Array<number>} widths - How wide each process's name is drawn (see widthOf).
 * @returns {Array<{x: number, y: number}>}
 */
export function zoneSlots(zone, widths) {
  let x = zone.x + CELL_RADIUS / 2
  return [...widths, 0].map((width) => {
    const room = zoneRoom(width)
    const slot = { x: x + (room - SYMBOL_WIDTH) / 2, y: zone.y + ZONE_ROW_TOP }
    x += room
    return slot
  })
}
