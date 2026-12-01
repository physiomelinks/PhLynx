import { reactive, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlacementLinks } from '../../../src/composables/usePlacementLinks.js'
import { getBuiltInPieceTemplate } from '../../../src/services/bioView/pieces/builtInTemplates.js'
import { relabelPiece, removePieces } from '../../../src/services/bioView/pieces/edits.js'
import { validatePieces } from '../../../src/services/bioView/pieces/model.js'
import { useBioPiecesStore } from '../../../src/stores/bioPiecesStore.js'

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
const valid = (raw) => validatePieces(raw).pieces

describe('placement links, worked out from the pieces and nodes alone', () => {
  let pieces, links, connect, disconnect

  beforeEach(() => {
    setActivePinia(createPinia())
    pieces = useBioPiecesStore()
    pieces.setPieces(valid(getBuiltInPieceTemplate('cardiomyocyte').pieces))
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
