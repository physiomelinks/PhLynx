import { expect } from 'vitest'

import { getBuiltInPieceTemplate } from '../../../src/services/bioView/pieces/builtInTemplates.js'
import { layoutPieces } from '../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../src/services/bioView/pieces/model.js'

/**
 * Validates raw pieces, failing the test on any error.
 *
 * @param {object[]} raw
 * @param {{ withoutWarnings?: boolean }} [options] `withoutWarnings` fails on a warning too.
 * @returns {object[]} The validated pieces.
 */
export function valid(raw, { withoutWarnings = false } = {}) {
  const { pieces, errors, warnings } = validatePieces(raw)
  expect(errors).toEqual([])
  if (withoutWarnings) expect(warnings).toEqual([])
  return pieces
}

/** The piece with an id. */
export const byId = (pieces, id) => pieces.find((piece) => piece.id === id)

/** Each piece's laid-out rectangle, by piece id. */
export const rectsOf = (pieces) => layoutPieces(pieces).rects

/** A rectangle's right edge. */
export const right = (rect) => rect.x + rect.width

/** A built-in template's raw pieces. */
export const template = (id) => getBuiltInPieceTemplate(id).pieces

/** A node bound to a site, with any further `bioView` fields. */
export const nodeOn = (id, site, extra = {}) => ({ id, data: { name: id, bioView: { site, ...extra } } })
