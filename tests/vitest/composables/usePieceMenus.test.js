import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

import { usePieceMenus } from '../../../src/composables/usePieceMenus.js'
import { layoutPieces, pieceKey } from '../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../src/services/bioView/pieces/model.js'

/**
 * A cell (membrane m round compartment c), a compartment e right of it, a tube t from c to e, a compartment d docked
 * on the cell's right side, and an image i.
 */
const PIECES = [
  { id: 'm', kind: 'membrane', label: 'M', encloses: ['c'], frame: { x: 0, y: 0, width: 300, height: 200 } },
  { id: 'c', kind: 'compartment', label: 'C' },
  { id: 'e', kind: 'compartment', label: 'E', frame: { x: 500, y: 0, width: 200, height: 200 } },
  { id: 't', kind: 'tube', label: 'T', ends: ['c', 'e'] },
  { id: 'd', kind: 'compartment', label: 'D', docks: [{ on: 'm', side: 'right', face: 'outside' }], depth: 60 },
  { id: 'i', kind: 'image', label: 'I', frame: { x: 0, y: 400, width: 100, height: 60 } },
]

const valid = (raw) => {
  const { pieces, errors } = validatePieces(raw)
  if (!pieces) throw new Error(errors.join('\n'))
  return pieces
}

/** The composable over those pieces, as BioFlow sets it up; `modules` gives each piece's module by piece id. */
function setUp({ pieces = valid(PIECES), modules = {} } = {}) {
  const piecesStore = { pieces }
  const { places } = layoutPieces(pieces)
  const keepEdit = vi.fn(async (raw) => !!raw)
  const removeThesePieces = vi.fn()
  const withOwedModules = vi.fn(async (type, edit) => edit())
  const editPiecesOnly = vi.fn(async () => true)
  const disconnect = vi.fn(async () => {})
  const renaming = ref(null)
  const renamingNode = ref(null)
  const chooseImage = vi.fn(async () => ({ id: 'cat.png', width: 40, height: 30 }))
  const skinMenu = vi.fn((id) => [{ label: `skins of ${id}` }])
  const menus = usePieceMenus({
    piecesStore,
    layout: ref(places),
    diagram: { nodes: ref([]), edges: ref([]), disconnectInstances: () => disconnect },
    pieces: {
      pieceById: (id) => pieces.find((piece) => piece.id === id),
      pieceName: (id) => `name of ${id}`,
      namedPieceOf: (place) => (place.kind === 'cell' ? (place.bulk ?? place.piece) : place.piece),
      sceneOptions: () => ({}),
      drawnSizeOf: () => () => null,
      keepEdit,
      removeThesePieces,
    },
    links: {
      moduleOfPiece: (id) => modules[id] ?? null,
      nameOf: (id) => `module ${id}`,
      withOwedModules,
      editPiecesOnly,
      siteTargets: ref([]),
      neighbourSites: () => [],
      connectToNeighbours: vi.fn(),
    },
    skins: {
      skinMenu,
      skinnedPieceOf: (place) => (place.kind === 'cell' ? place.bulk : place.piece),
      isJointNode: () => false,
      tonedPieceOf: (id) => (id === 'e' ? pieces.find((piece) => piece.id === 'e') : null),
      toneMenu: () => [{ label: 'Sky' }],
    },
    rename: { renaming, renamingNode },
    chooseImage,
  })
  const place = (id) => places.get(pieceKey(id))
  return {
    ...menus,
    place,
    keepEdit,
    removeThesePieces,
    withOwedModules,
    editPiecesOnly,
    renaming,
    renamingNode,
    chooseImage,
  }
}

const labels = (items) => items.map((item) => item.label ?? '—')
const byLabel = (items, label) => items.find((item) => item.label === label)
const byId = (list, id) => list.find((piece) => piece.id === id)

beforeEach(() => vi.clearAllMocks())

describe('usePieceMenus', () => {
  it('offers a compartment on its own renaming, its skin and colour, fitting and removing it', () => {
    const { pieceMenu, place, renaming, removeThesePieces } = setUp()
    const menu = pieceMenu(place('e'))
    expect(labels(menu)).toEqual(['—', 'Rename Piece…', 'Skin', 'Colour', 'Fit to Contents', 'Remove'])
    expect(byLabel(menu, 'Skin').items).toEqual([{ label: 'skins of e' }])
    byLabel(menu, 'Rename Piece…').command()
    expect(renaming.value).toEqual({ id: 'e', label: 'name of e', placeholder: 'name of e' })
    // With the tube on it, which can go alone.
    const remove = byLabel(menu, 'Remove').items
    expect(labels(remove)).toEqual(['name of e', '—', 'name of t'])
    remove[0].command()
    expect(removeThesePieces).toHaveBeenCalledWith(['e'])
  })

  it('renames a piece with a module as its module, except on that module’s own menu', () => {
    const { pieceMenu, place, renamingNode } = setUp({ modules: { e: 'module-e' } })
    const menu = pieceMenu(place('e'))
    byLabel(menu, 'Rename module module-e…').command()
    expect(renamingNode.value).toEqual({ id: 'module-e', name: 'module module-e' })
    expect(labels(pieceMenu(place('e'), 'module-e'))).not.toContain('Rename module module-e…')
    expect(pieceMenu(null)).toEqual([])
  })

  it('offers a cell its inside’s and its membrane’s skins, and removing it whole, its membrane alone, or what is on it', () => {
    const { pieceMenu, place, removeThesePieces } = setUp()
    const menu = pieceMenu(place('m'))
    expect(labels(menu)).toEqual(['—', 'Rename Piece…', 'Skin', 'Membrane Skin', 'Fit to Contents', 'Remove'])
    expect(byLabel(menu, 'Skin').items).toEqual([{ label: 'skins of c' }])
    expect(byLabel(menu, 'Membrane Skin').items).toEqual([{ label: 'skins of m' }])
    const remove = byLabel(menu, 'Remove').items
    expect(labels(remove)).toEqual(['name of c (whole cell)', 'name of m only', '—', 'name of t'])
    remove[0].command()
    expect(removeThesePieces).toHaveBeenLastCalledWith(['m', 'c'])
    remove[3].command()
    expect(removeThesePieces).toHaveBeenLastCalledWith(['t'])
  })

  it('offers a tube reversing, and a bent one straightening', async () => {
    const pieces = valid(PIECES.map((piece) => (piece.id === 't' ? { ...piece, bends: [{ x: 400, y: -50 }] } : piece)))
    const { pieceMenu, place, keepEdit, withOwedModules, editPiecesOnly } = setUp({ pieces })
    const menu = pieceMenu(place('t'))
    expect(labels(menu)).toEqual(['—', 'Rename Piece…', 'Reverse Flow', 'Straighten Tube', 'Remove'])
    byLabel(menu, 'Straighten Tube').command()
    expect(byId(keepEdit.mock.lastCall[0], 't').bends).toBeUndefined()
    expect(keepEdit.mock.lastCall[1]).toBe('bio-pieces-straighten')
    await byLabel(menu, 'Reverse Flow').command()
    expect(withOwedModules).toHaveBeenCalledWith('bio-pieces-reverse', expect.any(Function))
    const [reversed, type] = editPiecesOnly.mock.lastCall
    expect(type).toBe('bio-pieces-reverse')
    expect(byId(reversed, 't').ends).toEqual(['e', 'c'])
  })

  it('offers a compartment docked on one membrane detaching it', () => {
    const { pieceMenu, place, keepEdit } = setUp()
    const menu = pieceMenu(place('d'))
    expect(labels(menu)).toContain('Detach')
    byLabel(menu, 'Detach').command()
    const [detached, type] = keepEdit.mock.lastCall
    expect(type).toBe('bio-pieces-undock')
    expect(byId(detached, 'd').docks).toBeUndefined()
    expect(byId(detached, 'd').frame).toBeDefined()
  })

  it('offers an image a picture and a skin, and once it has one, how solid it is drawn', async () => {
    const { pieceMenu, place, keepEdit, chooseImage, choosePictureFor } = setUp()
    const menu = pieceMenu(place('i'))
    expect(labels(menu)).toEqual(['—', 'Rename Piece…', 'Choose Picture…', 'Skin', 'Remove'])
    await choosePictureFor('i')
    expect(chooseImage).toHaveBeenCalledOnce()
    const [chosen, type] = keepEdit.mock.lastCall
    expect(type).toBe('bio-pieces-image-edit')
    expect(byId(chosen, 'i').image).toBe('cat.png')

    const pictured = setUp({ pieces: chosen })
    const again = pictured.pieceMenu(pictured.place('i'))
    expect(labels(again)).toEqual(['—', 'Rename Piece…', 'Replace Picture…', 'Skin', 'Opacity', 'Remove'])
    const opacity = byLabel(again, 'Opacity').items
    expect(labels(opacity)).toEqual(['100%', '75%', '50%', '25%'])
    expect(opacity[0].icon).toBe('pi pi-check')
    opacity[2].command()
    expect(byId(pictured.keepEdit.mock.lastCall[0], 'i').opacity).toBe(0.5)
  })

  it('offers a membrane’s own band whether the stretch under the pointer takes proteins, its skin, and Remove', () => {
    const { membraneMenu, place, keepEdit } = setUp()
    const menu = membraneMenu(place('m'), { x: 150, y: 0 })
    expect(labels(menu)[0]).toBe('—')
    const stretch = menu[1]
    expect(stretch.label).toMatch(/^Take No Proteins on "/)
    expect(labels(menu).slice(2)).toEqual(['Skin', 'Remove'])
    stretch.command()
    expect(keepEdit.mock.lastCall[1]).toBe('bio-pieces-site')
    expect(membraneMenu(place('e'))).toEqual([])
  })
})
