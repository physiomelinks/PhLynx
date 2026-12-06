import { describe, expect, it } from 'vitest'
import { ref } from 'vue'

import { useNodeEdgeIndex } from '../../../src/composables/useNodeEdgeIndex.js'

const edge = (id, source, target) => ({ id, source, target, data: { note: id } })

/** a–b, b–c and c–d, found by id as the diagram finds them. */
function setUp() {
  const edges = ref([edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('cd', 'c', 'd')])
  const findEdge = (id) => edges.value.find((each) => each.id === id)
  return { edges, ...useNodeEdgeIndex(edges, findEdge) }
}

describe('useNodeEdgeIndex', () => {
  it('finds the edges of both ends of an edge, as copies', () => {
    const { edges, rebuildNodeEdgeIndex, buildEdgeSubgraph } = setUp()
    rebuildNodeEdgeIndex()
    const subgraph = buildEdgeSubgraph(edges.value[1])
    expect([...subgraph.keys()].sort()).toEqual(['ab', 'bc', 'cd'])
    expect(subgraph.get('ab')).toEqual(edges.value[0])
    expect(subgraph.get('ab')).not.toBe(edges.value[0])
    expect([...buildEdgeSubgraph(edges.value[0]).keys()].sort()).toEqual(['ab', 'bc'])
  })

  it('keeps up with edges added and removed', () => {
    const { edges, rebuildNodeEdgeIndex, indexAddEdge, indexRemoveEdge, buildEdgeSubgraph } = setUp()
    rebuildNodeEdgeIndex()
    const ae = edge('ae', 'a', 'e')
    edges.value.push(ae)
    indexAddEdge(ae)
    expect([...buildEdgeSubgraph(edges.value[0]).keys()].sort()).toEqual(['ab', 'ae', 'bc'])
    // A removal names its ends where the edge is already gone.
    edges.value = edges.value.filter((each) => each.id !== 'ae')
    indexRemoveEdge({ id: 'ae', source: 'a', target: 'e' })
    expect([...buildEdgeSubgraph(edges.value[0]).keys()].sort()).toEqual(['ab', 'bc'])
    indexRemoveEdge({ id: 'ab' })
    expect([...buildEdgeSubgraph(edge('x', 'a', 'z')).keys()]).toEqual([])
  })
})
