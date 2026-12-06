import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useViewMenus } from '../../../src/composables/useViewMenus.js'

const SITE = { ref: 'pieces/m.top', label: 'M (top)', type: 'area', area: 'membrane' }

/**
 * The composable over a view of a module p (a protein bound to SITE), a module q on nothing, and a zone z with no
 * module, as BioFlow sets it up.
 */
function setUp({ withDisconnect = true, pieces = [{ id: 'm' }], hasSpecies = false, newModule = [] } = {}) {
  const nodes = ref([
    { id: 'p', data: { name: 'P', bioView: { speciesOrder: ['x'] } } },
    { id: 'q', data: { name: 'Q' } },
  ])
  const show = vi.fn()
  const contextMenu = ref({ show })
  const menuItems = ref([])
  const layout = ref(
    new Map([
      ['p', { kind: 'protein', instance: true }],
      ['q', { kind: 'card' }],
      ['z', { kind: 'zone', piece: 'z' }],
    ]),
  )
  const roles = ref(new Map([['p', { site: SITE.ref, skinContext: { target: 'protein' }, skin: 'generic' }]]))
  const actions = {
    nameOf: (id) => `name of ${id}`,
    renamingNode: ref(null),
    newModuleItem: vi.fn(() => newModule),
    takeOut: vi.fn(),
    trayPosition: () => ({ x: -100, y: 0 }),
    planContext: () => ({ layout: layout.value, roles: roles.value, bioViews: new Map() }),
    setChoice: vi.fn(),
    deleteWithPieces: vi.fn(),
    applyPlan: vi.fn(),
    bioViews: () => new Map([['q', { position: { x: 1, y: 2 }, skin: 's' }]]),
  }
  const pane = {
    piecesStore: { pieces },
    addTemplateMenu: vi.fn(() => [{ label: 'Cell' }]),
    savePiecesAsTemplate: vi.fn(),
    hasSpecies: ref(hasSpecies),
    speciesMenu: () => [{ label: 'Show Species' }],
  }
  const disconnect = vi.fn()
  const openEdgeDialog = vi.fn()
  const pieceMenu = vi.fn(() => [{ separator: true }, { label: 'Remove' }])
  const menus = useViewMenus({
    menu: { contextMenu, menuItems },
    view: { layout, roles, sites: ref([SITE]), pointerAt: () => ({ x: 0, y: 0 }) },
    diagram: {
      findNode: (id) => nodes.value.find((node) => node.id === id),
      findEdge: (id) => (id === 'edge' ? { id } : undefined),
      nodes,
      edges: ref([]),
      history: {},
      openEdgeDialog,
      parameterSetMenu: () => () => [{ label: 'Apply Parameter Set', items: [{ label: 'lumen', action: vi.fn() }] }],
      disconnectInstances: () => (withDisconnect ? disconnect : null),
    },
    skins: {
      isJointNode: () => false,
      moduleSkinMenu: vi.fn(() => [{ label: 'Generic' }]),
      skinnedPieceOfNode: () => null,
      skinMenu: () => [],
      skinLibraryMenu: () => [{ label: 'Load Skin Library…' }],
    },
    pieceMenus: { pieceMenu, membraneMenu: vi.fn(() => []) },
    actions,
    pane,
  })
  return { ...menus, show, menuItems, actions, pane, pieceMenu, disconnect }
}

const labels = (items) => items.map((item) => item.label ?? '—')
const byLabel = (items, label) => items.find((item) => item.label === label)
const event = () => ({ preventDefault: vi.fn(), clientX: 0, clientY: 0 })

beforeEach(() => vi.clearAllMocks())

describe('useViewMenus', () => {
  it('offers a bound protein renaming, its skin, connections, parameter sets, taking it out, and deleting it', () => {
    const { onNodeContextMenu, menuItems, show, actions } = setUp()
    const at = event()
    onNodeContextMenu({ event: at, node: { id: 'p', type: 'bioProtein' } })
    expect(at.preventDefault).toHaveBeenCalled()
    expect(show).toHaveBeenCalledWith(at)
    const menu = menuItems.value
    expect(labels(menu)).toEqual([
      'Rename…',
      'Skin',
      'Connections',
      'Apply Parameter Set',
      'Take Out of Membrane',
      'Unbind from "M (top)"',
      'Reset Species Order',
      '—',
      'Delete',
    ])
    byLabel(menu, 'Rename…').command()
    expect(actions.renamingNode.value).toEqual({ id: 'p', name: 'name of p' })
    byLabel(menu, 'Take Out of Membrane').command()
    expect(actions.takeOut).toHaveBeenCalledWith('p', expect.any(Map), 'bio-unbind')
    byLabel(menu, 'Reset Species Order').command()
    expect(actions.setChoice).toHaveBeenCalledWith('p', { speciesOrder: undefined }, 'bio-species-order')
    byLabel(menu, 'Delete').command()
    expect(actions.deleteWithPieces).toHaveBeenCalledWith(['p'])
  })

  it('offers a module on nothing no skin and no unbinding', () => {
    const { onNodeContextMenu, menuItems } = setUp()
    onNodeContextMenu({ event: event(), node: { id: 'q', type: 'bioCard' } })
    expect(labels(menuItems.value)).toEqual(['Rename…', 'Connections', 'Apply Parameter Set', '—', 'Delete'])
  })

  it('offers a piece with no module only its own menu, with a new module where there is a slot', () => {
    const { onNodeContextMenu, menuItems, show, pieceMenu } = setUp()
    onNodeContextMenu({ event: event(), node: { id: 'z', type: 'bioZone' } })
    expect(pieceMenu).toHaveBeenCalledWith({ kind: 'zone', piece: 'z' })
    expect(labels(menuItems.value)).toEqual(['Remove'])
    expect(show).toHaveBeenCalledOnce()

    const slot = setUp({ newModule: [{ label: 'New Module Here' }] })
    slot.onNodeContextMenu({ event: event(), node: { id: 'z', type: 'bioZone' } })
    expect(labels(slot.menuItems.value)).toEqual(['New Module Here', '—', 'Remove'])
  })

  it('shows no menu for a piece with nothing to offer', () => {
    const { onNodeContextMenu, show, pieceMenu } = setUp()
    pieceMenu.mockReturnValue([])
    onNodeContextMenu({ event: event(), node: { id: 'z', type: 'bioZone' } })
    expect(show).not.toHaveBeenCalled()
  })

  it('offers a shown connection deleting it, where the workspace can', () => {
    // Nothing under the pointer is a joint.
    document.elementsFromPoint = vi.fn(() => [])
    const { onEdgeContextMenu, menuItems, show } = setUp()
    onEdgeContextMenu({ event: event(), edge: { id: 'edge', source: 'p', target: 'q' } })
    expect(labels(menuItems.value)).toEqual(['Delete Connection'])
    expect(show).toHaveBeenCalledOnce()

    const none = setUp({ withDisconnect: false })
    none.onEdgeContextMenu({ event: event(), edge: { id: 'edge', source: 'p', target: 'q' } })
    expect(none.show).not.toHaveBeenCalled()
  })

  it('offers on the pane templates, saving the pieces, skin libraries, species mode and a re-layout', () => {
    const { onPaneContextMenu, menuItems, show, actions, pane } = setUp({ hasSpecies: true })
    onPaneContextMenu(event())
    expect(show).toHaveBeenCalledOnce()
    const menu = menuItems.value
    expect(labels(menu)).toEqual([
      'Add Template',
      'Save Pieces As Template File…',
      'Skin Libraries',
      'Species Mode',
      '—',
      'Re-layout Physiology',
    ])
    expect(pane.addTemplateMenu).toHaveBeenCalledWith({ x: 0, y: 0 })
    expect(byLabel(menu, 'Save Pieces As Template File…').command).toBe(pane.savePiecesAsTemplate)
    byLabel(menu, 'Re-layout Physiology').command()
    expect(actions.applyPlan).toHaveBeenCalledWith(new Map([['q', { skin: 's' }]]), 'bio-relayout')

    const bare = setUp({ pieces: [] })
    bare.onPaneContextMenu(event())
    expect(labels(bare.menuItems.value)).toEqual(['Add Template', 'Skin Libraries', '—', 'Re-layout Physiology'])
  })
})
