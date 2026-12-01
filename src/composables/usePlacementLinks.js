import { nextTick } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { neighbourNodes } from '../services/bioView/drop'
import { siteLinks, staleLinks } from '../services/bioView/links'
import { mergeFreeSpans } from '../services/bioView/pieces/edits'
import { PIECES_INSTANCE, boundToPieces, pieceSiteRef } from '../services/bioView/pieces/layout'
import { validatePieces } from '../services/bioView/pieces/model'
import { modulesOf, owedSites, placedSites } from '../services/bioView/pieces/pairing'
import { topologyOf } from '../services/bioView/pieces/topology'
import { isPlaceholderNameFor, placeholderName } from '../services/bioView/placeholders'
import { parseSiteRef } from '../services/bioView/siteRefs'
import { useBioPiecesStore } from '../stores/bioPiecesStore'
import { useFlowHistoryStore } from '../stores/historyStore'
import { useLibraryStore } from '../stores/libraryStore'
import { FLOW_IDS, NEW_INSTANCE_MODULE_REF } from '../utils/constants'
import { notify } from '../utils/notify'
import { useBioEdits } from './useBioEdits'

/**
 * Keeps the connections placement makes in line with the pieces: a module on a site of the pieces is joined to the
 * modules on the sites next to it, and an edit of the pieces that changes what lies next to what takes away the
 * placement edges to neighbours a module left and joins it to the ones it gained. All of it is worked out from the
 * pieces and the diagram's nodes and edges, so it runs the same from either view. Nothing here watches: each is
 * called by the edit it belongs to, in that edit's step.
 *
 * @param {Object} act - How the workspace makes and joins instances, each read when used, so it may be missing.
 * @param {() => Function|null} act.createInstance - Gives (module, bioView, data) => id.
 * @param {() => Function|null} act.connectInstances - Gives (links) => Promise.
 * @param {() => Function|null} act.disconnectInstances - Gives (edgeIds) => Promise.
 * @returns {Object} See the functions it returns.
 */
export function usePlacementLinks({ createInstance, connectInstances, disconnectInstances }) {
  const main = useVueFlow(FLOW_IDS.MAIN)
  const history = useFlowHistoryStore()
  const piecesStore = useBioPiecesStore()
  const libraryStore = useLibraryStore()
  const { editPieces: editPiecesOnly, renameInstance } = useBioEdits()

  const nameOf = (id) => main.findNode(id)?.data?.name ?? id
  /** The sites of the pieces with the modules on them, as they stand now. */
  const targets = () => placedSites(piecesStore.pieces, main.nodes.value)

  /**
   * The sites of the pieces next to a site, which a module dropped there connects to: the topology's neighbours.
   *
   * @param {{ref: string}} site
   * @returns {Array<{ref: string, relation: string}>}
   */
  function neighbourSites(site) {
    const parsed = parseSiteRef(site.ref)
    if (parsed?.instance !== PIECES_INSTANCE || !piecesStore.pieces.length) return []
    return topologyOf(piecesStore.pieces)
      .neighbours(parsed.path)
      .map(({ path, relation }) => ({ ref: pieceSiteRef(path), relation }))
  }

  /** The nodes a node dropped on a site connects to: those on the sites next to it not joined to it yet. */
  const neighboursAt = (site, id) => neighbourNodes(targets(), neighbourSites(site), { id, edges: main.edges.value })

  /**
   * Joins a node just bound to a site of the pieces to the nodes on the sites next to it, in the current step, by
   * the links the site's relationships make (see siteLinks).
   *
   * @param {string} id
   * @param {{ref: string, role: string}} site - The site it was bound to.
   * @returns {Promise<void>}
   */
  async function connectToNeighbours(id, site) {
    const connect = connectInstances()
    if (!connect) return
    const links = siteLinks(id, site.role, neighboursAt(site, id))
    if (links.length) await connect(links)
  }

  /** The site ref each module on the pieces holds, by its id. */
  const boundSites = () => boundToPieces(piecesStore.pieces, main.nodes.value).bound

  /**
   * Every node a node lies next to where it is placed now, joined to it or not: those on the sites next to its
   * site of the pieces.
   *
   * @param {string} id
   * @returns {Array<string>}
   */
  function placedNeighbours(id) {
    const ref = boundSites().get(id)
    if (!ref) return []
    return neighbourNodes(targets(), neighbourSites({ ref }), { id }).map((n) => n.id)
  }

  /**
   * Where some nodes lie before they move: each one's neighbours (see placedNeighbours).
   *
   * @param {Array<string>} ids
   * @returns {Map<string, Array<string>>}
   */
  const neighboursOf = (ids) => new Map(ids.map((id) => [id, placedNeighbours(id)]))

  /**
   * Takes away, in the current step, the edges placement made between nodes just moved and the neighbours they
   * left, so a protein moved to another facet no longer joins the fluid it left. An edge to such a neighbour drawn
   * or edited by hand stays, and the user is told (see staleLinks). Run once the move is applied; a fresh drop's
   * links follow it.
   *
   * @param {Map<string, Array<string>>} before - From neighboursOf, taken before the move.
   * @returns {Promise<void>}
   */
  async function dropStaleLinks(before) {
    const disconnect = disconnectInstances()
    if (!disconnect || !before.size) return
    // The nodes as the move leaves them.
    await nextTick()
    const remove = new Map()
    const keep = new Map()
    for (const [id, was] of before) {
      const stale = staleLinks(id, was, placedNeighbours(id), main.edges.value)
      stale.remove.forEach((edge) => remove.set(edge.id, edge))
      stale.keep.forEach((edge) => keep.set(edge.id, edge))
    }
    if (remove.size) await disconnect([...remove.keys()])
    if (!keep.size) return
    const names = [...keep.values()].map((edge) => `${nameOf(edge.source)} → ${nameOf(edge.target)}`).join(', ')
    const many = keep.size > 1
    notify.info({
      title: many ? 'Connections kept' : 'Connection kept',
      message:
        `${names} ${many ? 'were' : 'was'} drawn or edited by hand, so ${many ? 'they stay' : 'it stays'} ` +
        'though its modules are no longer neighbours.',
    })
  }

  /** Each tube's label, by its id. */
  const labelsOfTubes = () =>
    new Map(piecesStore.pieces.filter((piece) => piece.kind === 'tube').map((piece) => [piece.id, piece.label]))

  /** The module that is a compartment, membrane or tube, if it has one. */
  const moduleOfPiece = (pieceId) => [...modulesOf(piecesStore.pieces, main.nodes.value, [pieceId])][0] ?? null

  /**
   * Renames the module of each tube an edit renamed for what it now carries (a gap junction become a bridge), where
   * the module still has the name it was given for the tube's old label: one the user named keeps its name.
   *
   * @param {Map<string, string>} before - From labelsOfTubes, taken before the edit.
   * @returns {Promise<void>}
   */
  async function renameTubeModules(before) {
    for (const [id, label] of labelsOfTubes()) {
      const was = before.get(id)
      const module = was && was !== label ? moduleOfPiece(id) : null
      if (!module || !isPlaceholderNameFor(nameOf(module), was)) continue
      const others = main.nodes.value.filter((node) => node.id !== module).map((node) => node.data?.name)
      const name = placeholderName(label, others)
      if (name) await renameInstance(module, name)
    }
  }

  /** The modules on a site of the pieces. */
  const placedModuleIds = () => [...boundSites().keys()].filter((id) => main.findNode(id))

  /**
   * Brings the placement edges in line with the pieces after an edit of them moved what lies next to what, as a
   * reparented cell, a re-docked compartment or a re-ended tube does: the placement edges to neighbours a module
   * left go (see dropStaleLinks), and it is joined to the ones it gained, by the links its site makes (see
   * siteLinks). Only new neighbours are joined, so an edge the user took away between neighbours that stay is not
   * put back. Run in the edit's step.
   *
   * @param {Map<string, Array<string>>} before - From neighboursOf, taken before the edit.
   * @returns {Promise<void>}
   */
  async function relinkPlaced(before) {
    await dropStaleLinks(before)
    const connect = connectInstances()
    if (!connect) return
    const bound = boundSites()
    const roles = new Map(targets().map((target) => [target.ref, target.role]))
    for (const id of placedModuleIds()) {
      const ref = bound.get(id)
      if (!ref || !roles.has(ref)) continue
      const was = new Set(before.get(id) ?? [])
      const gained = neighboursAt({ ref }, id).filter((other) => !was.has(other.id))
      const links = siteLinks(id, roles.get(ref), gained)
      // Each made in turn, so its far end sees it as joined and doesn't make it again.
      if (links.length) await connect(links)
    }
  }

  /**
   * Gives each compartment, membrane and tube with no module a new, empty one, named for it and joined to what is
   * next to it, in the step already open.
   *
   * @returns {Promise<void>}
   */
  async function fillOwedModules() {
    const module = libraryStore.availableModules.get(NEW_INSTANCE_MODULE_REF) ?? null
    const create = createInstance()
    if (!module || !create) return
    for (const site of owedSites(piecesStore.pieces, main.nodes.value)) {
      const ref = pieceSiteRef(site.path)
      // Named for the piece, which is drawn by its module's name.
      const name = placeholderName(
        site.label,
        main.nodes.value.map((node) => node.data?.name),
      )
      const id = create(module, { site: ref }, { name })
      // The diagram takes it in before it is joined to its neighbours, as the next one is to it.
      await nextTick()
      await connectToNeighbours(id, { ref, role: site.role })
    }
  }

  /**
   * Makes an edit and gives each compartment, membrane and tube it leaves with no module a new, empty one, all as
   * one step: none is ever without a module (see pieces/pairing.js).
   *
   * @param {string} type - The step's type.
   * @param {() => Promise<boolean>} edit - Whether it made a change.
   * @returns {Promise<boolean>}
   */
  async function withOwedModules(type, edit) {
    history.startBatch()
    try {
      const before = neighboursOf(placedModuleIds())
      const tubeLabels = labelsOfTubes()
      const done = await edit()
      if (done) {
        await fillOwedModules()
        await relinkPlaced(before)
        await renameTubeModules(tubeLabels)
      }
      return done
    } finally {
      history.endBatch(type)
    }
  }

  /**
   * The pieces with the stretches of each membrane side that nothing keeps apart any more joined back up (see
   * mergeFreeSpans), as a dock that left, or a compartment that went, leaves them: so docking and undocking again
   * leaves a side as it was.
   *
   * @param {ReadonlyArray<Object>} pieces - Validated.
   * @returns {ReadonlyArray<Object>}
   */
  function joinFreeStretches(pieces) {
    const { occupants } = boundToPieces(pieces, main.nodes.value)
    const occupied = new Set([...occupants].filter(([, ids]) => ids.length).map(([path]) => path))
    const raw = mergeFreeSpans(pieces, occupied)
    return (raw && validatePieces(raw).pieces) || pieces
  }

  /**
   * Replaces the pieces with an edit of them, as one step, each compartment, membrane and tube left with no module
   * given one (see withOwedModules), and the placement edges brought in line. Every edit of the pieces a user makes
   * goes through it, from either view.
   *
   * @param {ReadonlyArray<Object>} next - Validated.
   * @param {string} [type='bio-pieces-edit']
   * @returns {Promise<boolean>}
   */
  const editPieces = (next, type = 'bio-pieces-edit') =>
    withOwedModules(type, () => editPiecesOnly(joinFreeStretches(next), type))

  return {
    connectToNeighbours,
    dropStaleLinks,
    editPieces,
    fillOwedModules,
    moduleOfPiece,
    neighbourSites,
    neighboursAt,
    neighboursOf,
    withOwedModules,
  }
}
