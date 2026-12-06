/** The keys the pieces' places and sites go by, in the view's layout and in a node's bioView. */

import { siteRef } from '../siteRefs.js'

/** The key a piece's place has in the view's layout. */
export const pieceKey = (id) => `pc:${id}`

/** The instance every site of the pieces is named under. */
export const PIECES_INSTANCE = 'pieces'

/** The key a piece's grip's place has: what it does to the piece, and the piece. */
export const gripKey = (what, id) => `grip:${what}:${id}`

/** A site of the pieces, as a node's bioView names it. */
export const pieceSiteRef = (path) => siteRef(PIECES_INSTANCE, path)
