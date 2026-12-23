/**
 * What passes between the workspace diagram and the physiological view's pieces: the instances the view makes and
 * joins in the diagram, the diagram's Delete and paste where they take or give pieces, and the pairing of pieces and
 * modules in a workspace just loaded.
 */

import { computed, nextTick } from 'vue'

import { deleteInstances, deletionMessage, planDeletion } from '../services/bioView/deletion'
import { pieceSiteRef } from '../services/bioView/pieces/layout'
import { owedSites, pieceNameOf, piecesOrphanedBy, piecesOwed } from '../services/bioView/pieces/pairing'
import { topologyOf } from '../services/bioView/pieces/topology'
import { placeholderName } from '../services/bioView/placeholders'
import { getId as getNextNodeId } from '../utils/nodes'
import { notify } from '../utils/notify'

/**
 * The bridge between the diagram and the physiological view.
 *
 * @param {Object} options
 * @param {Object} options.diagram - The workspace diagram: `nodes` and `edges` (refs), `findNode`, `getSelectedNodes`
 *   and `getSelectedEdges` (refs), `removeNodes` and `removeEdges`.
 * @param {Object} options.instances - How instances are made and joined: `createInstanceNode` and `buildInstanceNode`
 *   (from useInstanceDrop), `connectNodes` (from useConnect) and `pasteSelection` (from useWorkspaceClipboard).
 * @param {Object} options.driving - How edges couple by annotations: `recordEdit` and `findIncidentEdgeIds` (from
 *   useNodeDataHistory), and `prepareDriving`, `findNodesToDrive` and `driveEdgesNow` (from useAnnotationDrivenEdges).
 * @param {Object} options.stores - `libraryStore`, `bioPiecesStore` and `historyStore`.
 * @param {Object} options.pieces - `pairing` (from usePiecePairing) and `editPieces` (from usePlacementLinks).
 * @param {Function} options.choose - The confirm dialog's choose.
 * @returns {{deletesPieces: import('vue').ComputedRef<boolean>, deleteDiagramSelection: Function,
 *   pasteWithPieces: Function, createBioInstance: Function, connectBioInstances: Function,
 *   disconnectBioInstances: Function, fillLoadedPieces: Function}}
 */
export function useBioBridge({ diagram, instances, driving, stores, pieces, choose }) {
  const { nodes, edges, findNode, getSelectedNodes, getSelectedEdges, removeNodes, removeEdges } = diagram
  const { createInstanceNode, buildInstanceNode, connectNodes, pasteSelection } = instances
  const { recordEdit, findIncidentEdgeIds, prepareDriving, findNodesToDrive, driveEdgesNow } = driving
  const { libraryStore, bioPiecesStore, historyStore } = stores
  const { pairing, editPieces } = pieces

  /**
   * Whether the diagram's selection holds a compartment's, membrane's or tube's module, which is that piece: its Delete
   * then takes the piece and everything on it too (see deleteDiagramSelection), not the diagram's own.
   */
  const deletesPieces = computed(() => {
    if (!bioPiecesStore.pieces.length) return false
    const selected = getSelectedNodes.value
    if (!selected.some((node) => node.data?.bioView?.site)) return false
    return (
      piecesOrphanedBy(
        bioPiecesStore.pieces,
        nodes.value,
        selected.map((node) => node.id),
      ).length > 0
    )
  })

  /**
   * Deletes the diagram's selection as the physiology view's Delete does: the modules, the compartments, membranes and
   * tubes they are, everything that goes with those, and the modules on all of it, asking once when that takes more
   * than was selected; the selected connections too. One undo step.
   *
   * @returns {Promise<void>}
   */
  async function deleteDiagramSelection() {
    const pieces = bioPiecesStore.pieces
    const plan = planDeletion(pieces, nodes.value, { instances: getSelectedNodes.value.map((node) => node.id) })
    if (plan.errors.length) {
      notify.error({ title: 'Could not delete the selection', message: plan.errors.join(' ') })
      return
    }
    const message = deletionMessage(plan, {
      pieceName: (id) => pieceNameOf(pieces, nodes.value, id),
      nodeName: (id) => findNode(id)?.data?.name ?? id,
    })
    if (message) {
      const answer = await choose({
        header: 'Delete selection?',
        message,
        severity: 'warning',
        acceptLabel: 'Delete',
        rejectLabel: 'Cancel',
      })
      if (answer !== 'accept') return
    }
    const edgeIds = getSelectedEdges.value.map((edge) => edge.id)
    await deleteInstances(
      plan.going.filter((id) => findNode(id)),
      {
        removeNodes,
        history: historyStore,
        before: async () => {
          if (edgeIds.length) removeEdges(edgeIds)
        },
        after: () => (plan.next ? editPieces(plan.next, 'bio-pieces-remove') : null),
      },
    )
  }

  /**
   * Pastes what was copied, as the clipboard does, giving each copy of a compartment's module a compartment of its own
   * in the paste's step: a copy is never on the piece its original is (see nodeDataForCopy), and a compartment's module
   * is always a compartment. A copy of a membrane's or tube's module is a card until it is put on one.
   *
   * @param {boolean} [atMouse=false]
   * @returns {Promise<void>}
   */
  async function pasteWithPieces(atMouse = false) {
    const pasted = await pasteSelection(atMouse)
    const compartments = new Set(
      topologyOf(bioPiecesStore.pieces)
        .sites.filter((site) => site.kind === 'single' && ['region', 'cytosol'].includes(site.role))
        .map((site) => pieceSiteRef(site.path)),
    )
    const ids = (pasted ?? [])
      .filter(({ id, from }) => compartments.has(from?.data?.bioView?.site) && !findNode(id)?.data?.bioView?.site)
      .map(({ id }) => id)
    if (ids.length) pairing.giveCompartments(ids)
  }

  /** Where an instance made outside the diagram goes in it: right of the other instances, out of their way. */
  function besideInstances() {
    // Nodes made a moment ago aren't measured yet, so they count at a card's usual width.
    const width = (node) => node.dimensions?.width || 220
    return nodes.value.length
      ? {
          x: Math.max(...nodes.value.map((node) => node.position.x + width(node))) + 120,
          y: Math.min(...nodes.value.map((node) => node.position.y)),
        }
      : { x: 0, y: 0 }
  }

  /**
   * Adds an instance made in the physiological view. In the diagram it goes right of the other
   * instances, out of their way; where it goes in the physiological view is its bioView.
   *
   * @param {Object} moduleData - A library module.
   * @param {Object} bioView - { position } for one put loose; { site } for one made on a site of the pieces; empty
   *   for one then bound to a site.
   * @param {{ name?: string|null }} [options] - name: its instance name, free and sanitised, for the one it would be
   *   given.
   * @returns {string} The new node's id.
   */
  function createBioInstance(moduleData, bioView, { name = null } = {}) {
    const extra = { bioView, ...(name && { name }) }
    const { nodeId } = createInstanceNode(moduleData, besideInstances(), [], extra, { centre: false })
    // Placed where it is meant to stay, so history mustn't re-centre the add once it is measured.
    historyStore.lastChangeWasAddSetter(false)
    return nodeId
  }

  /**
   * Joins instances by the links a physiological view drop makes, each edge coupled as its link is (see
   * linkCouplings). Run inside the drop's history batch; the edges land in it before this resolves.
   *
   * @param {Array<{from: string, to: string, kind: string}>} links - Node ids, from siteLinks.
   * @returns {Promise<number>} How many edges were added.
   */
  async function connectBioInstances(links) {
    let added = 0
    for (const { from, to, kind } of links) {
      if (await connectNodes({ source: from, target: to }, { link: kind })) added += 1
    }
    // The edge changes are recorded on the next tick.
    await nextTick()
    // The nodes' places changed, so their other edges between annotated nodes couple anew.
    await driveEdgesAt([...new Set(links.flatMap(({ from, to }) => [from, to]))])
    return added
  }

  /**
   * Removes the edges a physiological view move left behind (see staleLinks), recorded like any edge removal, and
   * re-derives the couplings of the edges left at their ends, whose places changed. Run inside the move's history
   * batch.
   *
   * @param {Array<string>} edgeIds
   * @returns {Promise<void>}
   */
  async function disconnectBioInstances(edgeIds) {
    const gone = edges.value.filter((edge) => edgeIds.includes(edge.id))
    if (!gone.length) return
    removeEdges(gone.map((edge) => edge.id))
    // The removal is recorded on the next tick, and each end's handle turns ghost a tick or two after it: wait them
    // all out, so they land in the move's step and one undo takes the whole move back.
    await new Promise((resolve) => setTimeout(resolve, 0))
    await driveEdgesAt([...new Set(gone.flatMap(({ source, target }) => [source, target]))])
  }

  /**
   * Re-derives the couplings of the edges at some nodes, whose places may have changed, as a recorded edit (see
   * driveEdgesByAnnotations). Run it inside a history batch to make it part of one undo step.
   *
   * @param {Array<string>} nodeIds
   * @returns {Promise<void>}
   */
  async function driveEdgesAt(nodeIds) {
    const edgeIds = findIncidentEdgeIds(nodeIds)
    if (!edgeIds.length) return
    await prepareDriving()
    await recordEdit({
      type: 'add-annotated-ports',
      // Driving an edge may add ports at its far end too.
      nodeIds: [...new Set([...nodeIds, ...findNodesToDrive(edgeIds)])],
      keys: ['ports'],
      edgeIds,
      apply: () => driveEdgesNow({ edgeIds }),
    })
  }

  /**
   * Pairs the pieces and modules of a workspace just loaded, outside the history, as none is ever without the other
   * (see pieces/pairing.js), so a workspace saved before then opens whole: each compartment's module on no piece is
   * given a compartment, and each compartment, membrane and tube with no module a new, empty one, named for it.
   *
   * @returns {Promise<void>}
   */
  function fillLoadedPieces() {
    return pairing.whilePaused(async () => {
      // The loose modules' kinds, which their sidecars say.
      const loose = nodes.value.filter((node) => !node.data?.bioView?.site && node.data?.mathRef)
      const mathRefs = [...new Set(loose.map((node) => node.data.mathRef))]
      await Promise.all(mathRefs.map((mathRef) => libraryStore.ensureModuleAnnotations(mathRef).catch(() => null)))
      pairing.giveCompartments(piecesOwed(bioPiecesStore.pieces, nodes.value, pairing.kindOf), { record: false })
      fillEmptyPieces()
    })
  }

  /** Gives each compartment, membrane and tube with no module a new, empty one, outside the history. */
  function fillEmptyPieces() {
    const module = libraryStore.newInstanceModule
    if (!module) return
    for (const site of owedSites(bioPiecesStore.pieces, nodes.value)) {
      const name = placeholderName(
        site.label,
        nodes.value.map((node) => node.data?.name),
      )
      const nodeId = getNextNodeId(nodes.value.map((node) => node.id))
      const extra = { bioView: { site: pieceSiteRef(site.path) }, ...(name && { name }) }
      const { node } = buildInstanceNode(nodeId, module, besideInstances(), [], extra)
      // Set, not added, so the load records no step.
      nodes.value = [...nodes.value, node]
    }
  }

  return {
    deletesPieces,
    deleteDiagramSelection,
    pasteWithPieces,
    createBioInstance,
    connectBioInstances,
    disconnectBioInstances,
    fillLoadedPieces,
  }
}
