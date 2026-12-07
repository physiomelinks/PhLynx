/**
 * What a piece of the physiological view offers from its menu: renaming it, its skins and colour, fitting it to its
 * contents, reversing or straightening a tube, a picture for an image, which stretches of a membrane take proteins,
 * detaching or moving it out of where it stands, and removing it or what is on it.
 */

import { nextTick } from 'vue'

import { notify } from '../utils/notify'
import { OPACITIES, checkIcon } from '../services/bioView/menus'
import { neighbourNodes } from '../services/bioView/drop'
import { isPlacementEdge } from '../services/bioView/links'
import { validatePieces } from '../services/bioView/pieces/model'
import { occupiedPaths, pieceNames } from '../services/bioView/pieces/layout'
import { topologyOf } from '../services/bioView/pieces/topology'
import { dropScene, stretchAt } from '../services/bioView/pieces/drop'
import { removeDock, replaceImage, setImageOpacity, setSpanSite } from '../services/bioView/pieces/edits'
import { bendTube, fitToContents, reverseTube } from '../services/bioView/pieces/moves'
import { detachPiece, moveOut, outOf } from '../services/bioView/pieces/relocate'

/**
 * The menus of the pieces.
 *
 * @param {Object} options
 * @param {Object} options.piecesStore - The view's pieces.
 * @param {import('vue').Ref<Map<string, Object>>} options.layout - The view's places, by node id.
 * @param {Object} options.diagram - The diagram: its `nodes` and `edges` (refs), and `disconnectInstances()`, which
 *   gives the function that removes edges by id, or null where there is none.
 * @param {Object} options.pieces - Reading and editing the pieces: `pieceById(id)`, `pieceName(id)` (how a piece is
 *   named in a menu), `namedPieceOf(place)` (the piece a cell's or region's name is), `sceneOptions()` and
 *   `drawnSizeOf(id)` (how the view lays them out), `keepEdit(raw, type, failed)` (keeps an edit as one step) and
 *   `removeThesePieces(ids)` (removes pieces as Delete does).
 * @param {Object} options.links - The modules on the pieces (see usePlacementLinks): `moduleOfPiece`, `nameOf`,
 *   `withOwedModules`, `editPiecesOnly` (keeps pieces as one step, leaving their modules), `siteTargets` (a ref of the
 *   drop targets), `neighbourSites` and `connectToNeighbours`.
 * @param {Object} options.skins - From useBioSkins: `skinMenu`, `skinnedPieceOf`, `isJointNode`, `tonedPieceOf` and
 *   `toneMenu`.
 * @param {Object} options.rename - The refs the rename dialogs open on: `renaming` (a piece) and `renamingNode` (an
 *   instance).
 * @param {() => Promise<Object|null>} options.chooseImage - Asks for a picture file (see useBioImages).
 * @returns {{pieceMenu: Function, membraneMenu: Function, choosePictureFor: Function}}
 */
export function usePieceMenus({ piecesStore, layout, diagram, pieces, links, skins, rename, chooseImage }) {
  const { nodes, edges, disconnectInstances } = diagram
  const { pieceById, pieceName, namedPieceOf, sceneOptions, drawnSizeOf, keepEdit, removeThesePieces } = pieces
  const { moduleOfPiece, nameOf, withOwedModules, editPiecesOnly, siteTargets, neighbourSites, connectToNeighbours } =
    links
  const { skinMenu, skinnedPieceOf, isJointNode, tonedPieceOf, toneMenu } = skins
  const { renaming, renamingNode } = rename

  /**
   * What can be done to a piece from its menu: rename it, change its skin, fit it to its contents, straighten a bent
   * tube, and remove it or what is on it.
   *
   * @param {Object} place - The piece's place.
   * @returns {Array<Object>} Menu items, after a separator; none for a place that is no piece.
   */
  function pieceMenu(place, nodeId = null) {
    const piece = place?.piece && pieceById(place.piece)
    if (!piece) return []
    const isStructure = place.kind === 'cell' || place.kind === 'region'
    const named = isStructure ? namedPieceOf(place) : piece.id
    // A compartment, membrane or tube is renamed as its module, which the menu of that module's own node already does.
    const module = moduleOfPiece(named)
    const items = []
    if (module && module !== nodeId) {
      items.push({
        label: `Rename ${nameOf(module)}…`,
        icon: 'pi pi-pencil',
        command: () => (renamingNode.value = { id: module, name: nameOf(module) }),
      })
    } else if (!module) {
      items.push({
        label: 'Rename Piece…',
        icon: 'pi pi-pencil',
        command: () => (renaming.value = { id: named, label: pieceName(named), placeholder: pieceName(named) }),
      })
    }
    // A cell's inside and its membrane each have their own skins.
    const areaItems = isStructure && skinnedPieceOf(place) ? skinMenu(skinnedPieceOf(place)) : []
    if (areaItems.length) items.push({ label: 'Skin', icon: 'pi pi-image', items: areaItems })
    const membraneItems = place.kind === 'cell' || place.kind === 'membrane' ? skinMenu(place.piece) : []
    if (membraneItems.length) {
      items.push({
        label: place.kind === 'cell' ? 'Membrane Skin' : 'Skin',
        icon: 'pi pi-circle',
        items: membraneItems,
      })
    }
    // A tube's joint, where its ends touch; the vessel along a conduit between compartments apart is the view's.
    // Not again on the menu of the module drawn as the joint, which offers it already.
    const jointItems =
      piece.kind === 'tube' && place.joint && place.joint !== 'conduit' && !(nodeId && isJointNode(nodeId))
        ? skinMenu(piece.id)
        : []
    if (jointItems.length) items.push({ label: 'Skin', icon: 'pi pi-image', items: jointItems })
    const toned = isStructure && tonedPieceOf(skinnedPieceOf(place))
    if (toned) items.push({ label: 'Colour', icon: 'pi pi-palette', items: toneMenu(toned) })
    if (piece.kind === 'image') items.push(...imageMenu(piece))
    if (piece.frame && piece.kind !== 'zone' && piece.kind !== 'image') {
      items.push({
        label: 'Fit to Contents',
        icon: 'pi pi-arrows-alt',
        command: () =>
          keepEdit(fitToContents(piecesStore.pieces, piece.id, { sizeOf: drawnSizeOf(piece.id) }), 'bio-pieces-resize'),
      })
    }
    if (piece.kind === 'tube') {
      items.push({ label: 'Reverse Flow', icon: 'pi pi-arrow-right-arrow-left', command: () => reverseFlow(piece.id) })
    }
    if (piece.kind === 'tube' && piece.bends?.length) {
      items.push({
        label: 'Straighten Tube',
        icon: 'pi pi-minus',
        command: () => keepEdit(bendTube(piecesStore.pieces, piece.id, null), 'bio-pieces-straighten'),
      })
    }
    if (piece.kind === 'compartment' && piece.docks?.length > 1) items.push(detachMenu(piece))
    items.push(...relocateMenu(piece))
    items.push(...removeMenu(place, piece))
    return [{ separator: true }, ...items]
  }

  /**
   * Reverses a tube, as one step: its ends swap, and the placement edges between its module and theirs are made again
   * the other way. An edge drawn or edited by hand is left as it is.
   *
   * @param {string} tubeId
   * @returns {Promise<boolean>}
   */
  async function reverseFlow(tubeId) {
    const raw = reverseTube(piecesStore.pieces, tubeId)
    const pieces = raw && validatePieces(raw).pieces
    if (!pieces) return false
    const module = moduleOfPiece(tubeId)
    return withOwedModules('bio-pieces-reverse', async () => {
      if (!(await editPiecesOnly(pieces, 'bio-pieces-reverse'))) return false
      if (!module || !disconnectInstances()) return true
      await nextTick()
      const ref = layout.value.get(module)?.site
      const site = ref && siteTargets.value.find((target) => target.ref === ref)
      if (!site) return true
      const ends = new Set(neighbourNodes(siteTargets.value, neighbourSites(site), { id: module }).map((n) => n.id))
      const flipped = edges.value.filter(
        (edge) =>
          isPlacementEdge(edge) &&
          ((edge.source === module && ends.has(edge.target)) || (edge.target === module && ends.has(edge.source))),
      )
      if (flipped.length) await disconnectInstances()(flipped.map((edge) => edge.id))
      await connectToNeighbours(module, site)
      return true
    })
  }

  /**
   * Asks for a picture file and gives an image it, as one step. Called from a click, as a browser only opens its file
   * picker on one: the placeholder's button (see BioImage), or the image's menu.
   *
   * @param {string} pieceId
   */
  async function choosePictureFor(pieceId) {
    const picture = await chooseImage()
    if (picture) await keepEdit(replaceImage(piecesStore.pieces, pieceId, picture.id, picture), 'bio-pieces-image-edit')
  }

  /**
   * What an image's menu offers: a picture, chosen or another, and how solid it is drawn; or a skin made for images,
   * which takes the picture's place.
   */
  function imageMenu(piece) {
    const opacity = piece.opacity ?? 1
    const chooseItem = {
      label: piece.image ? 'Replace Picture…' : 'Choose Picture…',
      icon: 'pi pi-upload',
      command: () => choosePictureFor(piece.id),
    }
    const skin = { label: 'Skin', icon: 'pi pi-palette', items: skinMenu(piece.id) }
    if (!piece.image) return [chooseItem, skin]
    return [
      chooseItem,
      skin,
      {
        label: 'Opacity',
        icon: 'pi pi-sun',
        items: OPACITIES.map((each) => ({
          label: `${Math.round(each * 100)}%`,
          icon: checkIcon(each === opacity),
          command: () => keepEdit(setImageOpacity(piecesStore.pieces, piece.id, each), 'bio-pieces-image-edit'),
        })),
      },
    ]
  }

  /**
   * What a cell's membrane's own menu offers of its piece: whether the stretch of it under the pointer takes proteins
   * (see stretchSiteMenu), its skin, and Remove as its cell's menu has it.
   *
   * @param {Object} cellPlace
   * @param {{x: number, y: number}|null} [point] - Where it was right-clicked, in flow coordinates.
   */
  function membraneMenu(cellPlace, point = null) {
    const piece = cellPlace?.piece && pieceById(cellPlace.piece)
    if (piece?.kind !== 'membrane') return []
    const skin = skinMenu(piece.id)
    return [
      { separator: true },
      ...stretchSiteMenu(piece.id, point),
      ...(skin.length ? [{ label: 'Skin', icon: 'pi pi-circle', items: skin }] : []),
      ...removeMenu(cellPlace, piece),
    ]
  }

  /**
   * The items that let a stretch of a membrane, or a fold of it, take proteins or not (see setSpanSite): the one under
   * the pointer, found by where it is on the outline whether it takes proteins or not; and each that takes none, which
   * shows no slot, so it can be found again from anywhere on the outline.
   *
   * @param {string} membraneId
   * @param {{x: number, y: number}|null} point
   */
  function stretchSiteMenu(membraneId, point) {
    const here = point && stretchAt(dropScene(piecesStore.pieces, sceneOptions()), membraneId, point)
    const item = (stretch) => ({
      label: stretch.site ? `Take No Proteins on "${stretch.label}"` : `Take Proteins on "${stretch.label}"`,
      icon: stretch.site ? 'pi pi-ban' : 'pi pi-check-circle',
      command: () => setStretchSite(stretch.path, !stretch.site),
    })
    const off = [
      ...topologyOf(piecesStore.pieces).spansOf(membraneId),
      ...piecesStore.pieces.filter((piece) => piece.kind === 'fold' && piece.membrane === membraneId),
    ]
      .filter((each) => each.site === false)
      .map((each) => ({ path: each.path ?? each.id, label: each.label, site: false }))
      .filter((each) => each.path !== here?.path)
    return [
      ...(here ? [item(here)] : []),
      ...(off.length ? [{ label: 'Stretches Taking No Proteins', icon: 'pi pi-eye-slash', items: off.map(item) }] : []),
    ]
  }

  /**
   * Lets a stretch of a membrane, or a fold, take proteins or not, as one step; one with proteins on it keeps taking
   * them, and a message says why.
   *
   * @param {string} path - '<membrane>.<span>', or a fold's id.
   * @param {boolean} on
   * @returns {Promise<boolean>}
   */
  function setStretchSite(path, on) {
    const result = setSpanSite(piecesStore.pieces, path, on, occupiedPaths(piecesStore.pieces, nodes.value))
    if (result.error) {
      notify.info({ title: 'It still has proteins on it', message: result.error })
      return Promise.resolve(false)
    }
    return keepEdit(result.pieces, 'bio-pieces-site', 'Could not change what it takes')
  }

  /**
   * The Remove item of a piece's menu: the piece, or with a submenu, a cell whole or its membrane alone, and what is on
   * it (folds, process zones, tubes), each with what goes with it.
   */
  function removeMenu(place, piece) {
    const remove = (ids, label) => ({ label, command: () => removeThesePieces(ids) })
    const item = { label: 'Remove', icon: 'pi pi-minus-circle' }
    if (place.kind !== 'cell' && place.kind !== 'region') return [{ ...item, command: remove([piece.id]).command }]
    const all = piecesStore.pieces
    const inside = place.kind === 'cell' ? place.bulk : piece.id
    const enclosed = place.kind === 'cell' ? piece.encloses : []
    const parts = [
      ...all.filter((each) => each.kind === 'fold' && each.membrane === piece.id),
      ...all.filter((each) => each.kind === 'zone' && each.compartment === inside),
      ...all.filter(
        (each) => each.kind === 'tube' && each.ends.some((end) => end === inside || enclosed.includes(end)),
      ),
    ].map((each) => remove([each.id], pieceName(each.id)))
    const wholeItems =
      place.kind === 'cell'
        ? [
            remove([piece.id, ...enclosed], `${pieceName(namedPieceOf(place))} (whole cell)`),
            remove([piece.id], `${pieceName(piece.id)} only`),
          ]
        : [remove([piece.id], pieceName(piece.id))]
    if (wholeItems.length === 1 && !parts.length) return [{ ...item, command: wholeItems[0].command }]
    return [{ ...item, items: [...wholeItems, ...(parts.length ? [{ separator: true }, ...parts] : [])] }]
  }

  /**
   * Keeps a piece put somewhere else (see pieces/relocate.js) as one step, or says why it can't go there.
   *
   * @param {{pieces: Array<Object>|null, error?: string}} result
   * @param {string} failed - The title of what went wrong.
   * @param {string} [type='bio-pieces-relocate'] - The step's type, which names it for undo.
   * @returns {Promise<boolean>}
   */
  async function keepRelocation(result, failed, type = 'bio-pieces-relocate') {
    if (!result.pieces) {
      notify.error({ title: failed, message: result.error ?? 'It can’t go there.' })
      return false
    }
    return keepEdit(result.pieces, type, failed)
  }

  /** Where each piece is drawn in the view, with the modules on them. */
  const drawnRects = () => dropScene(piecesStore.pieces, sceneOptions()).rects

  /** Takes a compartment off every membrane and fold it is docked to, leaving it standing where it is, as one step. */
  const detachFromAll = (pieceId) =>
    keepRelocation(
      detachPiece(piecesStore.pieces, pieceId, drawnRects(), pieceNames(piecesStore.pieces, nodes.value)),
      'Could not detach it',
      'bio-pieces-undock',
    )

  /**
   * What a piece's menu offers of what Alt and a drag do: Detach, for a compartment against one membrane side or fold,
   * which leaves it standing where it is; and Move Out, for a compartment or cell standing in a compartment, which
   * stands it beside that one.
   */
  function relocateMenu(piece) {
    const items = []
    if (piece.kind === 'compartment' && piece.docks?.length === 1) {
      items.push({
        label: 'Detach',
        icon: 'pi pi-link',
        command: () => detachFromAll(piece.id),
      })
    }
    const from = outOf(piecesStore.pieces, piece.id, pieceNames(piecesStore.pieces, nodes.value))
    if (from) {
      items.push({
        label: `Move Out of ${from.label}`,
        icon: 'pi pi-sign-out',
        command: () =>
          keepRelocation(
            moveOut(piecesStore.pieces, piece.id, drawnRects(), pieceNames(piecesStore.pieces, nodes.value)),
            'Could not move it out',
            'bio-pieces-move-out',
          ),
      })
    }
    return items
  }

  /**
   * Takes one of the docks of a compartment docked to several membranes or folds away: one item for each, and one for
   * them all, which leaves it standing where it is.
   */
  function detachMenu(piece) {
    const SIDE_WORDS = { top: 'top', bottom: 'bottom', left: 'left side', right: 'right side' }
    return {
      label: 'Detach From',
      icon: 'pi pi-link',
      items: piece.docks
        .map((dock, index) => {
          const target = pieceById(dock.on)
          const name = target ? pieceName(target.id) : dock.on
          return {
            label: dock.side ? `${name} (${SIDE_WORDS[dock.side]})` : name,
            command: () =>
              keepEdit(removeDock(piecesStore.pieces, piece.id, index), 'bio-pieces-undock', 'Could not detach it'),
          }
        })
        .concat([
          { separator: true },
          {
            label: 'All of Them',
            command: () => detachFromAll(piece.id),
          },
        ]),
    }
  }

  return { pieceMenu, membraneMenu, choosePictureFor }
}
