import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('../../../src/utils/save', () => ({ downloadJson: vi.fn() }))

import { useBioSkins } from '../../../src/composables/useBioSkins.js'
import { layoutPieces, pieceKey } from '../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../src/services/bioView/pieces/model.js'
import { NO_SKIN } from '../../../src/services/bioView/skinContext.js'
import { SKIN_LIMITS } from '../../../src/services/bioView/skins.js'
import { notify } from '../../../src/utils/notify'
import { downloadJson } from '../../../src/utils/save'

/** A cell (membrane m round compartment c) and a compartment e on its own. */
const pieces = validatePieces([
  { id: 'm', kind: 'membrane', label: 'M', encloses: ['c'], frame: { x: 0, y: 0, width: 300, height: 200 } },
  { id: 'c', kind: 'compartment', label: 'C' },
  { id: 'e', kind: 'compartment', label: 'E', frame: { x: 400, y: 0, width: 200, height: 200 } },
]).pieces

const PROTEIN = { skinContext: { target: 'protein', family: 'symbol', terms: [] }, skin: 'generic' }

/** The composable over those pieces, with one module (p, a protein), as BioFlow sets it up. */
function setUp({ localLibraries = [], pieces: shown = pieces } = {}) {
  const piecesStore = { pieces: shown }
  const skinStore = {
    adoptSkin: vi.fn(),
    addSvg: vi.fn(() => ({ skin: { id: 'local:art' }, errors: [], warnings: [] })),
    addLocalLibrary: vi.fn(),
    removeLocalLibrary: vi.fn(),
    localLibraries,
  }
  const keepEdit = vi.fn(async (raw) => !!raw)
  const setChoices = vi.fn(async () => true)
  const addFromFile = vi.fn(async () => ({ library: { name: 'Mine', skins: [{}, {}] }, warnings: [] }))
  const skins = useBioSkins({
    skinStore,
    piecesStore,
    layout: ref(layoutPieces(shown).places),
    roles: ref(new Map([['p', PROTEIN]])),
    findNode: (id) => (id === 'p' ? { id } : undefined),
    pieceById: (id) => shown.find((piece) => piece.id === id),
    keepEdit,
    setChoices,
    addFromFile,
  })
  return { ...skins, skinStore, keepEdit, setChoices, addFromFile }
}

const byId = (list, id) => list.find((piece) => piece.id === id)
const labels = (items) => items.map((item) => item.label ?? '—')

beforeEach(() => vi.clearAllMocks())

describe('useBioSkins', () => {
  it('finds the piece whose skin each node of the view chooses', () => {
    const { skinnedPieceOfNode, skinnedPieceOf, isJointNode } = setUp()
    expect(skinnedPieceOfNode(pieceKey('m'))).toBe('c')
    expect(skinnedPieceOfNode(pieceKey('e'))).toBe('e')
    expect(skinnedPieceOfNode('p')).toBeNull()
    expect(skinnedPieceOf({ kind: 'cell', piece: 'm', bulk: 'c' })).toBe('c')
    expect(isJointNode(pieceKey('e'))).toBe(false)
  })

  it('offers a compartment no skin, the skins for it, and a file', () => {
    const { skinMenu, keepEdit, skinStore } = setUp()
    const menu = skinMenu('c')
    expect(labels(menu)).toEqual(['None', 'Rod inner segment', 'Rod outer segment', '—', 'Load SVG…'])
    expect(menu[0].icon).toBe('pi pi-check')
    menu[2].command()
    expect(keepEdit).toHaveBeenCalledWith(expect.any(Array), 'bio-pieces-skin', 'Could not change its skin')
    expect(byId(keepEdit.mock.lastCall[0], 'c').skin).toEqual({ ref: 'rod-outer-segment' })
    expect(skinStore.adoptSkin).toHaveBeenCalledWith('rod-outer-segment')
    expect(skinMenu('nope')).toEqual([])
  })

  it('offers an area drawn with a skin how it fills and how solid, keeping the rest of its choice', () => {
    const skinned = pieces.map((piece) => (piece.id === 'c' ? { ...piece, skin: { ref: 'rod-outer-segment' } } : piece))
    const { skinMenu, keepEdit } = setUp({ pieces: skinned })
    const menu = skinMenu('c')
    expect(labels(menu)).toEqual([
      'None',
      'Rod inner segment',
      'Rod outer segment',
      '—',
      'Fill',
      'Strength',
      'Load SVG…',
    ])
    expect(menu[2].icon).toBe('pi pi-check')
    const fill = menu[4].items
    expect(labels(fill)).toEqual(['Fit Inside', 'Cover', 'Stretch'])
    fill[1].command()
    expect(byId(keepEdit.mock.lastCall[0], 'c').skin).toEqual({ ref: 'rod-outer-segment', mode: 'cover' })
    expect(labels(menu[5].items)).toEqual(['100%', '75%', '50%', '25%'])
  })

  it('offers a membrane its line skins, with no None, Fill or file', () => {
    const { skinMenu } = setUp()
    const menu = skinMenu('m')
    expect(labels(menu)).not.toContain('None')
    expect(labels(menu)).not.toContain('Load SVG…')
    expect(menu.find((item) => item.icon === 'pi pi-check')?.label).toBe('Lipid bilayer')
  })

  it('draws a module with a skin by its own choice, and a piece’s node by its piece’s', async () => {
    const { chooseSkin, setChoices, keepEdit, skinStore } = setUp()
    await chooseSkin(['p'], 'channel')
    expect(setChoices).toHaveBeenCalledWith(['p'], { skin: 'channel' }, 'bio-skin')
    expect(skinStore.adoptSkin).toHaveBeenCalledWith('channel')
    await chooseSkin([pieceKey('m')], NO_SKIN)
    const [raw, type] = keepEdit.mock.calls[0]
    expect(type).toBe('bio-pieces-skin')
    expect(byId(raw, 'c').skin).toEqual({ ref: NO_SKIN })
  })

  it('says what each node is for its skin, and the skin it is drawn with', () => {
    const { skinOf } = setUp()
    expect(skinOf('p')).toEqual({ context: PROTEIN.skinContext, skin: 'generic' })
    expect(skinOf(pieceKey('m'))).toMatchObject({ context: { target: 'cytosol' }, skin: null })
    expect(skinOf('nothing')).toBeNull()
  })

  it('colours a compartment, but not a membrane’s bulk, and ticks the colour it has', async () => {
    const { toneOf, tonedPieceOf, toneMenu, chooseTone, keepEdit } = setUp()
    expect(tonedPieceOf('c')).toBeNull()
    expect(toneOf(pieceKey('e'))).toBe('sky')
    const menu = toneMenu(byId(pieces, 'e'))
    expect(menu.filter((item) => item.icon === 'pi pi-check').map((item) => item.tone)).toEqual(['sky'])
    await chooseTone([pieceKey('e')], 'sky')
    expect(keepEdit).toHaveBeenLastCalledWith(null, 'bio-pieces-tone', 'Could not change its colour')
    const other = menu.find((item) => item.tone !== 'sky')
    await other.command()
    expect(byId(keepEdit.mock.lastCall[0], 'e').tone).toBe(other.tone)
  })

  it('loads an SVG for the piece it was asked for, and refuses one too big', async () => {
    const { skinMenu, skinFileInput, onSkinFile, skinStore, keepEdit } = setUp()
    const click = vi.fn()
    skinFileInput.value = { click }
    skinMenu('e').at(-1).command()
    expect(click).toHaveBeenCalledOnce()
    const file = new File(['<svg/>'], 'art.svg', { type: 'image/svg+xml' })
    const event = { target: { files: [file], value: 'art.svg' } }
    await onSkinFile(event)
    expect(event.target.value).toBe('')
    expect(skinStore.addSvg).toHaveBeenCalledWith('art.svg', '<svg/>', { appliesTo: ['extracellular'] })
    expect(byId(keepEdit.mock.lastCall[0], 'e').skin).toEqual({ ref: 'local:art' })

    const big = { name: 'big.svg', size: SKIN_LIMITS.bytes + 1 }
    await onSkinFile({ target: { files: [big], value: 'big.svg' } })
    expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not load big.svg' }))
    expect(skinStore.addSvg).toHaveBeenCalledOnce()
  })

  it('offers loading a skin library, and saving and removing the user’s own', async () => {
    const library = { id: 'local:lib', name: 'Mine', skins: [] }
    const { skinLibraryMenu, skinLibraryInput, onSkinLibraryFile, skinStore, addFromFile } = setUp({
      localLibraries: [library],
    })
    const menu = skinLibraryMenu()
    expect(labels(menu)).toEqual(['Load Skin Library…', 'Save Skin Library As File…', 'Remove Skin Library'])
    const click = vi.fn()
    skinLibraryInput.value = { click }
    menu[0].command()
    expect(click).toHaveBeenCalledOnce()
    menu[1].items[0].command()
    expect(downloadJson).toHaveBeenCalledOnce()
    menu[2].items[0].command()
    expect(skinStore.removeLocalLibrary).toHaveBeenCalledWith('local:lib')

    const file = new File(['{}'], 'lib.json')
    await onSkinLibraryFile({ target: { files: [file], value: 'lib.json' } })
    expect(addFromFile).toHaveBeenCalledWith(file, expect.any(Function), 'library', { what: 'a skin library' })
    expect(notify.success).toHaveBeenCalledWith({ title: 'Loaded Mine', message: '2 skins added to the Skin menus.' })
  })

  it('offers a protein the skins for it, then the skin libraries', () => {
    const { moduleSkinMenu, setChoices } = setUp()
    const menu = moduleSkinMenu('p', PROTEIN)
    expect(labels(menu)).not.toContain('None')
    expect(labels(menu).slice(-2)).toEqual(['—', 'Load Skin Library…'])
    expect(menu.filter((item) => item.icon === 'pi pi-check').map((item) => item.label)).toHaveLength(1)
    menu[0].command()
    expect(setChoices).toHaveBeenCalledWith(['p'], { skin: expect.any(String) }, 'bio-skin')
  })

  it('gives an area skin’s artwork, how it fills and how solid; nothing for none', () => {
    const { areaSkinOf } = setUp()
    expect(areaSkinOf(null)).toBeNull()
    expect(areaSkinOf({ ref: 'no-such-skin' })).toBeNull()
    const drawn = areaSkinOf({ ref: 'rod-outer-segment', mode: 'cover', opacity: 0.5 })
    expect(drawn).toMatchObject({ aspect: 'xMidYMid slice', opacity: 0.5 })
    expect(drawn.href).toMatch(/^data:image\/svg\+xml/)
  })
})
