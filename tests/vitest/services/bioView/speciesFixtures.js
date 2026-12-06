/** Layouts the species and name placement tests share. */

import { Position } from '@vue-flow/core'

import { layoutPhysiology } from '../../../../src/services/bioView/layout.js'
import { boundToPieces, layoutPieces } from '../../../../src/services/bioView/pieces/layout.js'
import { getBuiltInPieceTemplate } from '../../../../src/services/bioView/pieces/builtInTemplates.js'

/** Lays out an epithelial cell's pieces with the nodes bound to them, and the rest beside them, as useBioNodes does. */
export function epithelialPieces(nodes, roles) {
  const pieces = getBuiltInPieceTemplate('epithelial-cell').pieces
  const placedElsewhere = new Set(boundToPieces(pieces, nodes).bound.keys())
  const places = new Map([
    ...layoutPhysiology(nodes, roles, { placedElsewhere }).places,
    ...layoutPieces(pieces, { nodes }).places,
  ])
  return { places }
}

// A cell with a lumen above it and a protein in its top membrane, carrying Na⁺ from the lumen into the cell.
export const layout = new Map([
  ['cell', { kind: 'cell', rect: { x: 0, y: 200, width: 600, height: 400 } }],
  ['lumen', { kind: 'region', rect: { x: -100, y: 60, width: 800, height: 140 } }],
  ['porter', { kind: 'protein', cell: 'cell', x: 300, y: 200, outward: Position.Top }],
])

// An epithelial cell: GLUT2 and SGLT1 in its apical (top) membrane, GLUT2, Kir and NKA in its basolateral (bottom) one.
export const protein = (x, y, outward) => ({ kind: 'protein', cell: 'cell', x, y, outward })
export const epithelialCell = (width = 440) =>
  new Map([
    ['cell', { kind: 'cell', rect: { x: 0, y: 0, width, height: 240 } }],
    ['glut2api', protein(width * 0.36, 0, Position.Top)],
    ['sglt1', protein(width * 0.56, 0, Position.Top)],
    ['glut2bas', protein(width * 0.26, 240, Position.Bottom)],
    ['kir', protein(width * 0.46, 240, Position.Bottom)],
    ['nka', protein(width * 0.66, 240, Position.Bottom)],
  ])

export const labelOf = (id) => ({
  name: id === 'cell' ? 'epithelial' : id,
  detail: id === 'cell' ? '' : 'D-glucose · Na⁺',
})
export const hits = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
