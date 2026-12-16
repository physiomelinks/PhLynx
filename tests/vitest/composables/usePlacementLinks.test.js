import { reactive, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlacementLinks } from '../../../src/composables/usePlacementLinks.js'
import { addZone, relabelPiece, removePieces } from '../../../src/services/bioView/pieces/edits.js'
import { useBioPiecesStore } from '../../../src/stores/bioPiecesStore.js'
import { template, valid } from '../helpers/pieces.js'

const nodes = ref([])
const edges = ref([])

vi.mock('@vue-flow/core', async (importOriginal) => ({
  ...(await importOriginal()),
  useVueFlow: () => ({
    nodes,
    edges,
    findNode: (id) => nodes.value.find((node) => node.id === id),
    findEdge: () => undefined,
    removeNodes: (ids) => {
      const going = [...ids]
      nodes.value = nodes.value.filter((node) => !going.includes(node.id))
      edges.value = edges.value.filter((edge) => !going.includes(edge.source) && !going.includes(edge.target))
    },
    updateNodeData: () => {},
  }),
}))

const node = (id, site) => reactive({ id, data: { name: id, bioView: { site } } })

describe('placement links, worked out from the pieces and nodes alone', () => {
  let pieces, links, connect, disconnect

  beforeEach(() => {
    setActivePinia(createPinia())
    pieces = useBioPiecesStore()
    pieces.setPieces(valid(template('cardiomyocyte')))
    // A protein on the junctional SR, which faces the dyadic cleft, joined to the cleft's module by placement.
    nodes.value = [
      node('cytosol', 'pieces/myocyte'),
      node('lumen', 'pieces/sr'),
      node('cleft', 'pieces/cleft'),
      node('ryr', 'pieces/sr-membrane.junctional'),
    ]
    edges.value = [{ id: 'e1', source: 'cleft', target: 'ryr', data: { placement: 'across' } }]
    connect = vi.fn(async () => 1)
    disconnect = vi.fn(async () => {})
    links = usePlacementLinks({
      createInstance: () => null,
      connectInstances: () => connect,
      disconnectInstances: () => disconnect,
    })
  })

  it('joins a module to the neighbour an edit of the pieces gave it, as deleting the cleft does', async () => {
    const next = valid(removePieces(pieces.pieces, ['cleft']).pieces)
    expect(await links.editPieces(next, 'bio-pieces-remove')).toBe(true)
    expect(nodes.value.map((each) => each.id)).not.toContain('cleft')
    // The junctional SR now faces the cytosol.
    const made = connect.mock.calls.flatMap(([made]) => made)
    expect(made.some(({ from, to }) => [from, to].sort().join() === 'cytosol,ryr')).toBe(true)
  })

  it('joins nothing when an edit leaves every module with the neighbours it had', async () => {
    const next = valid(relabelPiece(pieces.pieces, 'sr', 'SR lumen'))
    expect(await links.editPieces(next, 'bio-pieces-rename')).toBe(true)
    expect(connect).not.toHaveBeenCalled()
    expect(disconnect).not.toHaveBeenCalled()
  })

  it('tells which modules lie next to one without the view’s layout', () => {
    expect(links.neighboursOf(['ryr']).get('ryr').sort()).toEqual(['cleft', 'lumen'])
    expect(links.neighboursOf(['nowhere']).get('nowhere')).toEqual([])
  })
})

describe('placement links of a state zone', () => {
  let pieces, links, connect, disconnect, zone

  beforeEach(() => {
    setActivePinia(createPinia())
    pieces = useBioPiecesStore()
    const added = addZone(valid(template('cardiomyocyte')), 'myocyte', 'state')
    zone = added.id
    pieces.setPieces(valid(added.pieces))
    // A state module in the cytosol's state zone, joined by placement to a protein on the surface sarcolemma; and a
    // protein on the junctional SR, which faces the cleft, not the cytosol.
    nodes.value = [
      node('cytosol', 'pieces/myocyte'),
      node('lumen', 'pieces/sr'),
      node('store', `pieces/${zone}`),
      node('ncx', 'pieces/sarcolemma.surface'),
      node('ryr', 'pieces/sr-membrane.junctional'),
    ]
    edges.value = [{ id: 'e1', source: 'ncx', target: 'store', data: { placement: 'across' } }]
    connect = vi.fn(async () => 1)
    disconnect = vi.fn(async () => {})
    links = usePlacementLinks({
      createInstance: () => null,
      connectInstances: () => connect,
      disconnectInstances: () => disconnect,
    })
  })

  it('lies next to the proteins its compartment meets', () => {
    expect(links.neighboursOf(['store']).get('store').sort()).toEqual(['cytosol', 'ncx'])
  })

  it('moved to another compartment, drops the proteins it left and joins those it meets there', async () => {
    const moved = pieces.pieces.map((piece) => (piece.id === zone ? { ...piece, compartment: 'sr' } : piece))
    expect(await links.editPieces(valid(moved), 'bio-pieces-move')).toBe(true)
    expect(disconnect).toHaveBeenCalledWith(['e1'])
    const made = connect.mock.calls.flatMap(([each]) => each)
    // The junctional SR's inner face is the SR lumen, so the protein runs into the zone.
    expect(made).toContainEqual({ from: 'ryr', to: 'store', kind: 'across' })
    expect(made.some(({ from, to }) => [from, to].includes('ncx'))).toBe(false)
  })
})
