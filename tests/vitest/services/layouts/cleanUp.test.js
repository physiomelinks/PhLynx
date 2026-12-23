import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'

vi.mock('../../../../src/services/layouts/cytoscape.js', () => ({
  relayoutNodes: vi.fn(async (nodes) => nodes.forEach((node, i) => (node.position = { x: 500 * i, y: 0 }))),
}))

import { cleanUpWorkspace } from '../../../../src/services/layouts/cleanUp.js'
import { useFlowHistoryStore } from '../../../../src/stores/historyStore.js'

it('is one undo step, which restores the positions and routes but keeps the step before it', async () => {
  setActivePinia(createPinia())
  const history = useFlowHistoryStore()
  const nodes = [
    { id: 'a', position: { x: 1, y: 2 } },
    { id: 'b', position: { x: 3, y: 4 } },
  ]
  const waypoints = [{ x: 5, y: 6 }]
  const edges = [
    { id: 'routed', data: { couplings: [1], waypoints } },
    { id: 'plain', data: { couplings: [] } },
  ]
  const find = (items) => (id) => items.find((item) => item.id === id)
  const importUndo = vi.fn()
  history.addCommand({ type: 'add', undo: importUndo, redo: vi.fn() })
  const cleaned = [
    { id: 'a', position: { x: 0, y: 0 } },
    { id: 'b', position: { x: 500, y: 0 } },
  ]

  await cleanUpWorkspace({ nodes, edges, findNode: find(nodes), findEdge: find(edges), history })
  expect(nodes).toEqual(cleaned)
  expect(edges.map((edge) => edge.data)).toEqual([{ couplings: [1] }, { couplings: [] }])
  expect(history.pointerIndex).toBe(1)
  expect(history.undoLabel).toBe('Clean up workspace')

  await history.undo()
  expect(nodes.map((node) => node.position)).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }])
  expect(edges[0].data).toEqual({ couplings: [1], waypoints })
  expect(importUndo).not.toHaveBeenCalled()

  await history.redo()
  expect(nodes).toEqual(cleaned)
  expect(edges[0].data).toEqual({ couplings: [1] })
})
