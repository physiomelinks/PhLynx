/**
 * Skins and colours in the physiological view: the skin and colour each piece, protein or process is drawn with, the
 * Skin and Colour submenus that choose them, SVG skins loaded from files, and the user's own skin libraries.
 */

import { computed, ref } from 'vue'

import { notify } from '../utils/notify'
import { downloadJson } from '../utils/save'
import { plural } from '../utils/text'
import { OPACITIES, checkIcon } from '../services/bioView/menus'
import { SKIN_ASPECT, SKIN_LIMITS, SKIN_MODES, skinHref } from '../services/bioView/skins'
import { topologyOf } from '../services/bioView/pieces/topology'
import { setTone, skinPiece } from '../services/bioView/pieces/edits'
import { TONES, toneLabel } from '../services/bioView/pieces/constants'
import { NO_SKIN, contextOfPiece } from '../services/bioView/skinContext'
import { allSkins, allowsNoSkin, resolveSkin, skinsFor } from '../services/bioView/skinRegistry'
import { skinLibraryFile } from '../services/bioView/skinLibrary'
import { summariseProblems } from '../services/bioView/templateFiles'

/**
 * Skins and colours.
 *
 * @param {Object} options
 * @param {Object} options.skinStore - The skin library store.
 * @param {Object} options.piecesStore - The view's pieces.
 * @param {import('vue').Ref<Map<string, Object>>} options.layout - The view's places, by node id.
 * @param {import('vue').Ref<Map<string, Object>>} options.roles - Each module's role, with its skinContext and skin.
 * @param {(id: string) => Object|undefined} options.findNode - Finds a node of the diagram.
 * @param {(id: string) => Object|undefined} options.pieceById - Finds a piece as the pieces are now.
 * @param {(raw: Array<Object>|null, type: string, failed?: string) => Promise<boolean>} options.keepEdit - Keeps an
 *   edit to the pieces as one step, or says why it can't be made.
 * @param {(ids: string[], patch: Object, type: string) => Promise} options.setChoices - Sets bioView fields of modules,
 *   as one step.
 * @param {Function} options.addFromFile - Reads a file the user chose and adds what it holds (see useTemplateFiles).
 * @returns {{skinFileInput: import('vue').Ref, skinLibraryInput: import('vue').Ref, onSkinFile: Function,
 *   onSkinLibraryFile: Function, areaSkinOf: Function, chooseSkin: Function, skinOf: Function, skinMenu: Function,
 *   moduleSkinMenu: Function, skinLibraryMenu: Function, skinnedPieceOf: Function, skinnedPieceOfNode: Function,
 *   isJointNode: Function, chooseTone: Function, toneOf: Function, tonedPieceOf: Function, toneMenu: Function}}
 */
export function useBioSkins({
  skinStore,
  piecesStore,
  layout,
  roles,
  findNode,
  pieceById,
  keepEdit,
  setChoices,
  addFromFile,
}) {
  /**
   * Draws nodes with a skin, NO_SKIN for none, as one step: a protein or process by its own choice, any other node by
   * its piece's (see skinnedPieceOfNode). A skin from a loaded library joins the workspace.
   *
   * @param {string[]} ids - Nodes of the view; all one thing, as the properties panel and menus choose for.
   * @param {string} skin - A skin's id, or NO_SKIN.
   */
  function chooseSkin(ids, skin) {
    const modules = ids.filter((id) => findNode(id) && !isJointNode(id) && roles.value.get(id)?.skinContext)
    skinStore.adoptSkin(skin)
    if (!modules.length) {
      let pieces = piecesStore.pieces
      for (const id of new Set(ids.map(skinnedPieceOfNode).filter(Boolean))) {
        const piece = pieces?.find((each) => each.id === id)
        pieces = piece ? skinPiece(pieces, id, pieceSkinFor(piece, skin)) : pieces
      }
      return keepSkinEdit(pieces === piecesStore.pieces ? null : pieces)
    }
    return setChoices(modules, { skin }, 'bio-skin')
  }

  /** Keeps a change to the pieces' skins as one step, or says why it can't be made (see keepEdit). */
  const keepSkinEdit = (raw) => keepEdit(raw, 'bio-pieces-skin', 'Could not change its skin')

  /**
   * The compartment a cell's or region's area skin is on: a cell's inside, a region's compartment. A cell with no
   * inside of its own (all of it docked compartments) has none.
   */
  const skinnedPieceOf = (place) => (place.kind === 'cell' ? place.bulk : place.piece)

  /** The artwork a piece's skin names, as its node draws it: nothing where the workspace has no such skin. */
  const skinArt = computed(
    () =>
      new Map(
        allSkins()
          .filter((skin) => skin.renderer === 'area')
          .map((skin) => [skin.id, skinHref(skin.svg)]),
      ),
  )
  /** How an area skin is drawn: its artwork, how it fills and how solid; null where it has no artwork. */
  const areaSkinOf = (skin) => {
    const href = skin && skinArt.value.get(skin.ref)
    if (!href) return null
    return { href, aspect: SKIN_ASPECT[skin.mode] ?? SKIN_ASPECT.contain, opacity: skin.opacity ?? 1 }
  }

  /**
   * Sets, or with null takes away, the skin a membrane or compartment is drawn with, as one step.
   *
   * @param {string} id - The piece's.
   * @param {{ref: string, mode?: string, opacity?: number}|null} skin
   */
  function setSkin(id, skin) {
    if (skin?.ref) skinStore.adoptSkin(skin.ref)
    return keepSkinEdit(skinPiece(piecesStore.pieces, id, skin))
  }

  /**
   * A piece that has a skin of its own (a compartment, a membrane, a tube or an image), what it is for its skin, and the
   * skin it is drawn with; null for any other.
   *
   * @param {string|null} id - The piece's.
   * @returns {{piece: Object, context: Object, drawn: Object|null}|null}
   */
  function pieceSkinChoice(id) {
    const piece = id && pieceById(id)
    const context = piece && contextOfPiece(topologyOf(piecesStore.pieces), id)
    if (!context || !['area', 'membrane', 'tube', 'image'].includes(context.family)) return null
    return { piece, context, drawn: resolveSkin(context, piece.skin) }
  }

  /** The skin a piece keeps for a choice: NO_SKIN for none, else the skin, filling as it did while it is the same one. */
  const pieceSkinFor = (piece, skinId) =>
    skinId === NO_SKIN ? { ref: NO_SKIN } : { ...(piece.skin?.ref === skinId ? piece.skin : {}), ref: skinId }

  /**
   * The piece whose skin a node of the view chooses: a cell's inside, a region's compartment, a membrane's band's
   * membrane, a tube's (by its room, or the module drawn as its joint); null for any other node.
   */
  function skinnedPieceOfNode(nodeId) {
    const place = layout.value.get(nodeId)
    if (place?.kind === 'cell' || place?.kind === 'region') return skinnedPieceOf(place)
    if (place?.kind === 'membrane') return place.piece ?? layout.value.get(place.cell)?.piece ?? null
    if (place?.kind === 'link') return (place.joint && place.piece) || null
    if (place?.kind === 'card' && place.joint && place.joint !== 'conduit')
      return layout.value.get(place.link)?.piece ?? null
    return null
  }

  /** Whether a node is a module drawn as its tube's joint, whose skin is the tube's. */
  const isJointNode = (nodeId) => {
    const place = layout.value.get(nodeId)
    return place?.kind === 'card' && !!place.joint
  }

  /**
   * What a node of the view is, for its skin, and the skin it is drawn with: a protein's or process's, else the piece's
   * it draws (see skinnedPieceOfNode).
   *
   * @param {string} nodeId
   * @returns {{context: Object, skin: string|null}|null} skin: null for none; null for a node with no skin.
   */
  function skinOf(nodeId) {
    const role = findNode(nodeId) && !isJointNode(nodeId) && roles.value.get(nodeId)
    if (role?.skinContext) return { context: role.skinContext, skin: role.skin }
    const choice = pieceSkinChoice(skinnedPieceOfNode(nodeId))
    return choice && { context: choice.context, skin: choice.drawn?.id ?? null }
  }

  const skinFileInput = ref(null)
  /** The piece a loaded skin is for. */
  let skinFileFor = null

  /** Adds the chosen SVG file to the workspace's skins and draws the piece it was loaded for with it. */
  async function onSkinFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    const target = skinFileFor
    skinFileFor = null
    if (!file) return
    if (file.size > SKIN_LIMITS.bytes) {
      return notify.error({
        title: `Could not load ${file.name}`,
        message: `A skin must be at most ${SKIN_LIMITS.bytes / 1024} KB.`,
      })
    }
    // It is offered for what the piece it was loaded for is.
    const context = target && contextOfPiece(topologyOf(piecesStore.pieces), target)
    const { skin, errors, warnings } = skinStore.addSvg(file.name, await file.text(), { appliesTo: [context?.target] })
    if (!skin)
      return notify.error({ title: `Could not load ${file.name}`, message: summariseProblems(errors), html: true })
    if (warnings.length)
      notify.warning({ title: `Loaded ${file.name}`, message: summariseProblems(warnings), html: true })
    if (target) setSkin(target, { ref: skin.id })
  }

  /**
   * The Skin submenu of a compartment, membrane, tube or image: none where it can have none, the skins for what it is
   * (those its term matches first), and for an area or image how the one it is drawn with fills it, and a file.
   */
  function skinMenu(id) {
    const choice = pieceSkinChoice(id)
    if (!choice) return []
    const { piece, context, drawn } = choice
    // Drawn with SVG artwork: an area, or an image, which is offered only skins made for images.
    const isArea = context.family === 'area' || context.family === 'image'
    // How it fills, kept while the skin it is drawn with is the one chosen.
    const current = isArea && drawn ? pieceSkinFor(piece, drawn.id) : null
    return [
      ...(allowsNoSkin(context.target)
        ? [{ label: 'None', icon: checkIcon(!drawn), command: () => setSkin(id, { ref: NO_SKIN }) }]
        : []),
      ...skinsFor(context, piece.skin).map((skin) => ({
        label: skin.name,
        icon: checkIcon(drawn?.id === skin.id),
        command: () => setSkin(id, pieceSkinFor(piece, skin.id)),
      })),
      ...(isArea ? [{ separator: true }] : []),
      ...(current
        ? [
            {
              label: 'Fill',
              icon: 'pi pi-arrows-alt',
              items: SKIN_MODES.map((mode) => ({
                label: { contain: 'Fit Inside', cover: 'Cover', stretch: 'Stretch' }[mode],
                icon: checkIcon((current.mode ?? SKIN_MODES[0]) === mode),
                command: () => setSkin(id, { ...current, mode }),
              })),
            },
            {
              label: 'Strength',
              icon: 'pi pi-circle',
              items: OPACITIES.map((opacity) => ({
                label: `${opacity * 100}%`,
                icon: checkIcon((current.opacity ?? 1) === opacity),
                command: () => setSkin(id, { ...current, opacity }),
              })),
            },
          ]
        : []),
      ...(isArea
        ? [
            {
              label: 'Load SVG…',
              icon: 'pi pi-upload',
              command: () => {
                skinFileFor = id
                skinFileInput.value?.click()
              },
            },
          ]
        : []),
    ]
  }

  /**
   * The compartment whose colour can be chosen: any but a membrane's bulk, whose colour the cell does not draw.
   *
   * @param {string|null} id - A piece's.
   * @returns {Object|null} The compartment; null for any other piece, or a bulk.
   */
  function tonedPieceOf(id) {
    const piece = id && piecesStore.pieces.find((each) => each.id === id && each.kind === 'compartment')
    if (!piece) return null
    const topology = topologyOf(piecesStore.pieces)
    const isBulk = piecesStore.pieces.some((each) => each.kind === 'membrane' && topology.bulkOf(each.id) === id)
    return isBulk ? null : piece
  }

  /** The colour a node of the view's compartment is drawn in; null for a node with no colour to choose. */
  const toneOf = (nodeId) => tonedPieceOf(skinnedPieceOfNode(nodeId))?.tone ?? null

  /** Draws the compartments of nodes in a colour, as one step. */
  function chooseTone(ids, tone) {
    return tonePieces(new Set(ids.map((each) => tonedPieceOf(skinnedPieceOfNode(each))).filter(Boolean)), tone)
  }

  /**
   * Draws compartments in a colour, as one step; those drawn in it already are left as they are.
   *
   * @param {Iterable<Object>} toned - The compartments, as tonedPieceOf gives them.
   * @param {string} tone - One of TONES.
   * @returns {Promise<boolean>}
   */
  function tonePieces(toned, tone) {
    let pieces = piecesStore.pieces
    for (const piece of toned) {
      if (piece.tone !== tone) pieces = setTone(pieces, piece.id, tone) ?? pieces
    }
    return keepEdit(pieces === piecesStore.pieces ? null : pieces, 'bio-pieces-tone', 'Could not change its colour')
  }

  /** The Colour submenu of a compartment: one item per tone, the one it is drawn in checked. */
  function toneMenu(piece) {
    return TONES.map((tone) => ({
      label: toneLabel(tone),
      tone,
      icon: checkIcon(piece.tone === tone),
      command: () => tonePieces([piece], tone),
    }))
  }

  const skinLibraryInput = ref(null)

  /** Adds the chosen skin library file to the user's own, or says what is wrong with it. */
  async function onSkinLibraryFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const added = await addFromFile(file, (raw) => skinStore.addLocalLibrary(raw), 'library', {
      what: 'a skin library',
    })
    if (!added) return
    const { library, warnings } = added
    const count = plural(library.skins.length, 'skin')
    if (warnings.length)
      notify.warning({ title: `Loaded ${library.name}`, message: summariseProblems(warnings), html: true })
    else notify.success({ title: `Loaded ${library.name}`, message: `${count} added to the Skin menus.` })
  }

  /** Downloads a skin library as a file anyone can load. */
  function saveSkinLibraryFile(library) {
    const { filename, text } = skinLibraryFile(library)
    downloadJson(filename, text)
  }

  /** Loading, saving and removing the user's own skin libraries. */
  function skinLibraryMenu() {
    const own = skinStore.localLibraries
    const each = (icon, label, act) => ({
      label,
      icon,
      items: own.map((library) => ({ label: library.name, command: () => act(library) })),
    })
    return [
      { label: 'Load Skin Library…', icon: 'pi pi-upload', command: () => skinLibraryInput.value?.click() },
      ...(own.length
        ? [
            each('pi pi-download', 'Save Skin Library As File…', saveSkinLibraryFile),
            each('pi pi-trash', 'Remove Skin Library', (library) => skinStore.removeLocalLibrary(library.id)),
          ]
        : []),
    ]
  }

  /**
   * The Skin submenu for a protein or process: None for a process, then the skins for what it is, those its
   * annotations match first, then the libraries.
   *
   * @param {string} nodeId
   * @param {Object} role - From resolveBioRole: its skinContext and the skin it is drawn with.
   */
  function moduleSkinMenu(nodeId, role) {
    const context = role.skinContext
    const item = (skin) => ({
      label: skin.name,
      icon: checkIcon(role.skin === skin.id),
      command: () => chooseSkin([nodeId], skin.id),
    })
    return [
      ...(allowsNoSkin(context.target)
        ? [
            {
              label: 'None',
              icon: checkIcon(!role.skin),
              command: () => chooseSkin([nodeId], NO_SKIN),
            },
            { separator: true },
          ]
        : []),
      ...skinsFor(context).map(item),
      { separator: true },
      ...skinLibraryMenu(),
    ]
  }

  return {
    skinFileInput,
    skinLibraryInput,
    onSkinFile,
    onSkinLibraryFile,
    areaSkinOf,
    chooseSkin,
    skinOf,
    skinMenu,
    moduleSkinMenu,
    skinLibraryMenu,
    skinnedPieceOf,
    skinnedPieceOfNode,
    isJointNode,
    chooseTone,
    toneOf,
    tonedPieceOf,
    toneMenu,
  }
}
