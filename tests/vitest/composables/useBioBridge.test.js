import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const mocks = vi.hoisted(() => ({
  planDeletion: vi.fn(),
  deletionMessage: vi.fn(),
  deleteInstances: vi.fn(),
  piecesOrphanedBy: vi.fn(),
  piecesOwed: vi.fn(),
  owedSites: vi.fn(),
  topologyOf: vi.fn(),
}))
vi.mock('../../../src/services/bioView/deletion', () => ({
  planDeletion: mocks.planDeletion,
  deletionMessage: mocks.deletionMessage,
  deleteInstances: mocks.deleteInstances,
}))
vi.mock('../../../src/services/bioView/pieces/pairing', () => ({
  pieceNameOf: (pieces, nodes, id) => `piece ${id}`,
  piecesOrphanedBy: mocks.piecesOrphanedBy,
  piecesOwed: mocks.piecesOwed,
  owedSites: mocks.owedSites,
}))
vi.mock('../../../src/services/bioView/pieces/topology', () => ({ topologyOf: mocks.topologyOf }))
vi.mock('../../../src/utils/notify', () => ({ notify: { error: vi.fn() } }))

import { useBioBridge } from '../../../src/composables/useBioBridge.js'
import { pieceSiteRef } from '../../../src/services/bioView/pieces/keys.js'
import { notify } from '../../../src/utils/notify'

const node = (id, x, data = {}) => ({
  id,
  position: { x, y: x / 2 },
  dimensions: { width: 100 },
  data: { name: id, ...data },
})

function setUp({ nodes = [], edges = [], selectedNodes = [], selectedEdges = [], pieces = [] } = {}) {
  const diagram = {
    nodes: ref(nodes),
    edges: ref(edges),
    findNode: (id) => diagram.nodes.value.find((each) => each.id === id),
    getSelectedNodes: ref(selectedNodes),
    getSelectedEdges: ref(selectedEdges),
    removeNodes: vi.fn(),
    removeEdges: vi.fn(),
  }
  const instances = {
    createInstanceNode: vi.fn(() => ({ nodeId: 'new' })),
    buildInstanceNode: vi.fn((id, module, position, handles, extra) => ({ node: { id, position, data: extra } })),
    connectNodes: vi.fn(async ({ source }) => source !== 'x'),
    pasteSelection: vi.fn(),
  }
  const driving = {
    recordEdit: vi.fn(async ({ apply }) => apply()),
    findIncidentEdgeIds: vi.fn(() => ['e1']),
    prepareDriving: vi.fn(),
    findNodesToDrive: vi.fn(() => ['far']),
    driveEdgesNow: vi.fn(),
  }
  const stores = {
    libraryStore: { newInstanceModule: { moduleRef: 'new' }, ensureModuleAnnotations: vi.fn(async () => null) },
    bioPiecesStore: { pieces },
    historyStore: { lastChangeWasAddSetter: vi.fn() },
  }
  const pieceTools = {
    pairing: { giveCompartments: vi.fn(), whilePaused: vi.fn((run) => run()), kindOf: vi.fn() },
    editPieces: vi.fn(),
  }
  const choose = vi.fn(async () => 'accept')
  const bridge = useBioBridge({ diagram, instances, driving, stores, pieces: pieceTools, choose })
  return { ...bridge, diagram, instances, driving, stores, ...pieceTools, choose }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useBioBridge', () => {
  it('says a selection deletes pieces only when it holds a module whose piece would be left without it', () => {
    const onSite = node('a', 0, { bioView: { site: 'pieces:p1' } })
    expect(setUp({ selectedNodes: [onSite] }).deletesPieces.value).toBe(false)
    expect(setUp({ selectedNodes: [node('b', 0)], pieces: [{}] }).deletesPieces.value).toBe(false)
    mocks.piecesOrphanedBy.mockReturnValue(['p1'])
    const { deletesPieces } = setUp({ nodes: [onSite], selectedNodes: [onSite], pieces: [{}] })
    expect(deletesPieces.value).toBe(true)
    expect(mocks.piecesOrphanedBy).toHaveBeenCalledWith([{}], [onSite], ['a'])
  })

  it('deletes nothing when the plan has errors', async () => {
    mocks.planDeletion.mockReturnValue({ errors: ['No.'], going: [] })
    const { deleteDiagramSelection, choose } = setUp({ selectedNodes: [node('a', 0)] })
    await deleteDiagramSelection()
    expect(notify.error).toHaveBeenCalledWith({ title: 'Could not delete the selection', message: 'No.' })
    expect(choose).not.toHaveBeenCalled()
    expect(mocks.deleteInstances).not.toHaveBeenCalled()
  })

  it('asks before deleting more than was selected, and keeps it all on cancel', async () => {
    mocks.planDeletion.mockReturnValue({ errors: [], going: ['a'] })
    mocks.deletionMessage.mockReturnValue('And its pieces.')
    const { deleteDiagramSelection, choose } = setUp({ nodes: [node('a', 0)], selectedNodes: [node('a', 0)] })
    choose.mockResolvedValue('reject')
    await deleteDiagramSelection()
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ message: 'And its pieces.' }))
    expect(mocks.deleteInstances).not.toHaveBeenCalled()
  })

  it('deletes the modules that are there with the selected connections, then edits the pieces', async () => {
    const a = node('a', 0)
    mocks.planDeletion.mockReturnValue({ errors: [], going: ['a', 'gone'], next: ['pieces'] })
    mocks.deletionMessage.mockReturnValue(null)
    const { deleteDiagramSelection, diagram, stores, editPieces, choose } = setUp({
      nodes: [a],
      selectedNodes: [a],
      selectedEdges: [{ id: 'e1' }],
      pieces: [{ id: 'p' }],
    })
    await deleteDiagramSelection()
    expect(choose).not.toHaveBeenCalled()
    expect(mocks.planDeletion).toHaveBeenCalledWith([{ id: 'p' }], [a], { instances: ['a'] })
    const [[ids, options]] = mocks.deleteInstances.mock.calls
    expect(ids).toEqual(['a'])
    expect(options.removeNodes).toBe(diagram.removeNodes)
    expect(options.history).toBe(stores.historyStore)
    await options.before()
    expect(diagram.removeEdges).toHaveBeenCalledWith(['e1'])
    options.after()
    expect(editPieces).toHaveBeenCalledWith(['pieces'], 'bio-pieces-remove')
    // The plan's names come from the pieces and nodes.
    const [, names] = mocks.deletionMessage.mock.calls[0]
    expect(names.pieceName('p')).toBe('piece p')
    expect(names.nodeName('a')).toBe('a')
    expect(names.nodeName('z')).toBe('z')
  })

  it('gives each pasted copy of a compartment’s module a compartment of its own', async () => {
    const region = pieceSiteRef('r')
    mocks.topologyOf.mockReturnValue({
      sites: [
        { kind: 'single', role: 'region', path: 'r' },
        { kind: 'single', role: 'membrane', path: 'm' },
      ],
    })
    const copies = [node('c1', 0), node('c2', 0), node('c3', 0, { bioView: { site: region } })]
    const { pasteWithPieces, instances, pairing } = setUp({ nodes: copies })
    instances.pasteSelection.mockResolvedValue([
      { id: 'c1', from: { data: { bioView: { site: region } } } },
      { id: 'c2', from: { data: { bioView: { site: pieceSiteRef('m') } } } },
      { id: 'c3', from: { data: { bioView: { site: region } } } },
    ])
    await pasteWithPieces(true)
    expect(instances.pasteSelection).toHaveBeenCalledWith(true)
    expect(pairing.giveCompartments).toHaveBeenCalledWith(['c1'])
  })

  it('adds an instance made in the physiological view right of the others, named as asked', () => {
    const { createBioInstance, instances, stores } = setUp({ nodes: [node('a', 0), node('b', 300)] })
    expect(createBioInstance({ moduleRef: 'm' }, { site: 's' }, { name: 'heart' })).toBe('new')
    expect(instances.createInstanceNode).toHaveBeenCalledWith(
      { moduleRef: 'm' },
      { x: 520, y: 0 },
      [],
      { bioView: { site: 's' }, name: 'heart' },
      { centre: false },
    )
    expect(stores.historyStore.lastChangeWasAddSetter).toHaveBeenCalledWith(false)
  })

  it('joins instances by links, counting the edges added, and couples the edges at their ends anew', async () => {
    const { connectBioInstances, instances, driving } = setUp()
    const added = await connectBioInstances([
      { from: 'a', to: 'b', kind: 'flow' },
      { from: 'x', to: 'b', kind: 'flow' },
    ])
    expect(added).toBe(1)
    expect(instances.connectNodes).toHaveBeenCalledWith({ source: 'a', target: 'b' }, { link: 'flow' })
    expect(driving.findIncidentEdgeIds).toHaveBeenCalledWith(['a', 'b', 'x'])
    expect(driving.recordEdit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'add-annotated-ports', nodeIds: ['a', 'b', 'x', 'far'], edgeIds: ['e1'] }),
    )
    expect(driving.driveEdgesNow).toHaveBeenCalledWith({ edgeIds: ['e1'] })
  })

  it('removes only the edges still there, and couples the edges at their ends anew', async () => {
    const edges = [{ id: 'e1', source: 'a', target: 'b' }]
    const { disconnectBioInstances, diagram, driving } = setUp({ edges })
    await disconnectBioInstances(['gone'])
    expect(diagram.removeEdges).not.toHaveBeenCalled()
    await disconnectBioInstances(['e1', 'gone'])
    expect(diagram.removeEdges).toHaveBeenCalledWith(['e1'])
    expect(driving.findIncidentEdgeIds).toHaveBeenCalledWith(['a', 'b'])
  })

  it('pairs a loaded workspace’s pieces and modules outside the history', async () => {
    const loose = node('a', 0, { mathRef: 'm1' })
    const placed = node('b', 200, { mathRef: 'm2', bioView: { site: 's' } })
    mocks.piecesOwed.mockReturnValue(['a'])
    mocks.owedSites.mockReturnValue([{ label: 'Membrane', path: 'm' }])
    const { fillLoadedPieces, stores, pairing, diagram, instances } = setUp({ nodes: [loose, placed], pieces: [{}] })
    await fillLoadedPieces()
    expect(pairing.whilePaused).toHaveBeenCalledOnce()
    expect(stores.libraryStore.ensureModuleAnnotations).toHaveBeenCalledExactlyOnceWith('m1')
    expect(pairing.giveCompartments).toHaveBeenCalledWith(['a'], { record: false })
    expect(instances.buildInstanceNode).toHaveBeenCalledWith('dndnode_0', { moduleRef: 'new' }, { x: 420, y: 0 }, [], {
      bioView: { site: pieceSiteRef('m') },
      name: 'Membrane',
    })
    expect(diagram.nodes.value.map((each) => each.id)).toEqual(['a', 'b', 'dndnode_0'])
  })
})
