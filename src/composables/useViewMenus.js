/**
 * The physiological view's context menus: a node's (an instance's, with its piece's where it draws or sits on one, or
 * a piece's with no module on it), a shown connection's, and the pane's.
 */

import { STRUCTURE_TYPES, planRelayout, planUnbind } from '../services/bioView/drop'
import { connectionsMenu } from '../services/bioView/connections'
import { deleteConnection, deletionLabel, deletionScope } from '../services/bioView/deletion'
import { primeMenuItems } from '../services/bioView/menus'
import { isPieceModule } from '../services/bioView/pieces/pairing'

/**
 * The view's context menus.
 *
 * @param {Object} options
 * @param {Object} options.menu - The view's PrimeVue context menu: `contextMenu` (its template ref) and `menuItems`
 *   (the ref of its model).
 * @param {Object} options.view - The view as laid out: `layout` (places by node id), `roles` and `sites` (refs), and
 *   `pointerAt(event)` (in flow coordinates).
 * @param {Object} options.diagram - The diagram: `findNode`, `findEdge`, `nodes` and `edges` (refs), `history`,
 *   `openEdgeDialog(edgeId)`, and `parameterSetMenu()` and `disconnectInstances()`, which give the workspace's
 *   functions, or null where there are none.
 * @param {Object} options.skins - From useBioSkins: `isJointNode`, `moduleSkinMenu`, `skinnedPieceOfNode`, `skinMenu`
 *   and `skinLibraryMenu`.
 * @param {Object} options.pieceMenus - From usePieceMenus: `pieceMenu` and `membraneMenu`.
 * @param {Object} options.actions - What the items do: `nameOf`, `renamingNode` (the ref the rename dialog opens on),
 *   `newModuleItem(event)`, `takeOut`, `trayPosition`, `planContext`, `setChoice`, `deleteWithPieces`, `applyPlan`
 *   and `bioViews`.
 * @param {Object} options.pane - What the pane's menu offers besides: `piecesStore`, `addTemplateMenu(point)`,
 *   `savePiecesAsTemplate`, `hasSpecies` (a ref) and `speciesMenu()`.
 * @returns {{onNodeContextMenu: Function, onEdgeContextMenu: Function, onPaneContextMenu: Function}}
 */
export function useViewMenus({ menu, view, diagram, skins, pieceMenus, actions, pane }) {
  const { contextMenu, menuItems } = menu
  const { layout, roles, sites, pointerAt } = view
  const { findNode, findEdge, nodes, edges, history, openEdgeDialog, parameterSetMenu, disconnectInstances } = diagram
  const { isJointNode, moduleSkinMenu, skinnedPieceOfNode, skinMenu, skinLibraryMenu } = skins
  const { pieceMenu, membraneMenu } = pieceMenus
  const {
    nameOf,
    renamingNode,
    newModuleItem,
    takeOut,
    trayPosition,
    planContext,
    setChoice,
    deleteWithPieces,
    applyPlan,
    bioViews,
  } = actions
  const { piecesStore, addTemplateMenu, savePiecesAsTemplate, hasSpecies, speciesMenu } = pane

  function onNodeContextMenu({ event, node }) {
    event.preventDefault()
    // A piece with no module on it, a zone or a grip, is no diagram node: only the piece's menu.
    const place = layout.value.get(node.id)
    if (!findNode(node.id)) {
      const here = newModuleItem(event)
      const items = pieceMenu(place)
      menuItems.value = [...here, ...items.slice(here.length ? 0 : 1)]
      if (!menuItems.value.length) return
      contextMenu.value.show(event)
      return
    }
    const role = roles.value.get(node.id)
    // On a structure, a slot or empty site under the pointer can take a new module.
    const here = STRUCTURE_TYPES.has(node.type) ? newModuleItem(event) : []
    const items = [
      ...(here.length ? [...here, { separator: true }] : []),
      {
        label: 'Rename…',
        icon: 'pi pi-pencil',
        command: () => (renamingNode.value = { id: node.id, name: nameOf(node.id) }),
      },
    ]
    if (role?.skinContext && !isJointNode(node.id)) {
      items.push({
        label: 'Skin',
        icon: 'pi pi-palette',
        items: moduleSkinMenu(node.id, role),
      })
    }
    // A module drawn as its tube's joint is drawn by the tube's skin.
    const jointTube = isJointNode(node.id) ? skinnedPieceOfNode(node.id) : null
    const jointItems = jointTube ? skinMenu(jointTube) : []
    if (jointItems.length) items.push({ label: 'Skin', icon: 'pi pi-image', items: jointItems })
    items.push(connectionsMenu(node.id, nodes.value, edges.value, openEdgeDialog))
    items.push(...primeMenuItems(parameterSetMenu()?.(node.id) ?? [], { 'Apply Parameter Set': 'pi pi-sliders-h' }))
    // On a piece of the pieces: what can be done to the piece itself.
    if (place?.piece) items.push(...pieceMenu(place, node.id))
    // A cell's membrane, which is a piece of its own: its skin, and what its cell's Remove offers.
    else if (place?.kind === 'membrane') {
      const point = pointerAt(event)
      items.push(...membraneMenu(layout.value.get(place.cell), point))
    }
    // A tube's module, drawn on it as a card, its joint or its vessel: the tube's own menu too.
    else if (place?.kind === 'card' && layout.value.get(place.link)?.piece) {
      items.push(...pieceMenu(layout.value.get(place.link), node.id))
    }
    // Bound to a row of a membrane or zone: unbound, it is drawn as its annotations say, beside the pieces. A
    // compartment's, membrane's or tube's module is that piece, and is never unbound.
    const bound = role?.site && place?.instance ? sites.value.find((entry) => entry.ref === role.site) : null
    const site = bound && !isPieceModule(bound) ? bound : null
    const unbind = () =>
      takeOut(node.id, planUnbind({ id: node.id, position: trayPosition(), ...planContext() }), 'bio-unbind')
    if (site && place?.kind === 'protein') {
      items.push({ label: 'Take Out of Membrane', icon: 'pi pi-sign-out', command: unbind })
    }
    if (site) {
      items.push({ label: `Unbind from "${site.label}"`, icon: 'pi pi-link', command: unbind })
    }
    if (findNode(node.id)?.data?.bioView?.speciesOrder) {
      items.push({
        label: 'Reset Species Order',
        icon: 'pi pi-sort-alt',
        command: () => setChoice(node.id, { speciesOrder: undefined }, 'bio-species-order'),
      })
    }
    items.push(
      { separator: true },
      {
        label: deletionLabel(node.id, nodes.value),
        icon: 'pi pi-trash',
        command: () => deleteWithPieces(deletionScope(node.id, nodes.value)),
      },
    )
    menuItems.value = items
    contextMenu.value.show(event)
  }

  /** A shown connection's menu: delete it, as the diagram would. */
  function onEdgeContextMenu({ event, edge }) {
    event.preventDefault()
    if (!disconnectInstances() || !findEdge(edge.id)) return
    const remove = {
      label: 'Delete Connection',
      icon: 'pi pi-trash',
      command: () => deleteConnection(edge.id, { disconnectInstances: disconnectInstances(), history }),
    }
    // A selected tube's connections cross its joint: on the joint, it is the tube's menu, with the connection's too.
    const joint = jointUnder(event, [edge.source, edge.target])
    if (joint) {
      onNodeContextMenu({ event, node: joint })
      menuItems.value = [...menuItems.value, { separator: true }, remove]
      return
    }
    menuItems.value = [remove]
    contextMenu.value.show(event)
  }

  /** The node of one of some modules drawn as their tube's joint that lies under the pointer, if any. */
  function jointUnder(event, ids) {
    const under = new Set(
      document
        .elementsFromPoint(event.clientX, event.clientY)
        .map((element) => element.closest?.('.vue-flow__node')?.dataset?.id)
        .filter(Boolean),
    )
    const id = ids.find((each) => under.has(each) && isJointNode(each))
    return id ? findNode(id) : null
  }

  function onPaneContextMenu(event) {
    event.preventDefault()
    const at = pointerAt(event)
    menuItems.value = [
      {
        label: 'Add Template',
        icon: 'pi pi-objects-column',
        items: addTemplateMenu(at),
      },
      ...(piecesStore.pieces.length
        ? [{ label: 'Save Pieces As Template File…', icon: 'pi pi-download', command: savePiecesAsTemplate }]
        : []),
      { label: 'Skin Libraries', icon: 'pi pi-palette', items: skinLibraryMenu() },
      ...(hasSpecies.value ? [{ label: 'Species Mode', icon: 'pi pi-share-alt', items: speciesMenu() }] : []),
      { separator: true },
      {
        label: 'Re-layout Physiology',
        icon: 'pi pi-th-large',
        command: () => applyPlan(planRelayout(bioViews()), 'bio-relayout'),
      },
    ]
    contextMenu.value.show(event)
  }

  return { onNodeContextMenu, onEdgeContextMenu, onPaneContextMenu }
}
