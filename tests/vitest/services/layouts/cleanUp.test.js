import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../../src/services/layouts/cytoscape.js', () => {
  const layoutReady = vi.fn(async () => {})
  const relayoutNodes = async (nodes) => {
    await layoutReady()
    nodes.forEach((node, i) => (node.position = { x: 500 * i, y: 0 }))
  }
  return { layoutReady, relayoutNodes }
})

import { cleanUpWorkspace } from '../../../../src/services/layouts/cleanUp.js'
import { layoutReady } from '../../../../src/services/layouts/cytoscape.js'
import { useFlowHistoryStore } from '../../../../src/stores/historyStore.js'

const find = (items) => (id) => items.find((item) => item.id === id)

beforeEach(() => setActivePinia(createPinia()))

it('is one undo step, which restores the positions and routes but keeps the step before it', async () => {
  const history = useFlowHistoryStore()
  const nodes = [
    { id: 'a', position: { x: 1, y: 2 } },
    { id: 'b', position: { x: 3, y: 4 } },
  ]
  const waypoints = [{ x: 5, y: 6 }]
  const edges = [
    { id: 'routed', data: { couplings: [1], waypoints } },
    { id: 'plain', data: { couplings: [] } },
    { id: 'bare' },
  ]
  const importUndo = vi.fn()
  history.addCommand({ type: 'add', undo: importUndo, redo: vi.fn() })
  const cleaned = [
    { id: 'a', position: { x: 0, y: 0 } },
    { id: 'b', position: { x: 500, y: 0 } },
  ]

  await cleanUpWorkspace({ nodes, edges, findNode: find(nodes), findEdge: find(edges), history })
  expect(nodes).toEqual(cleaned)
  expect(edges.map((edge) => edge.data)).toEqual([{ couplings: [1] }, { couplings: [] }, undefined])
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

it('keeps a drag made while the layout library loads, and a second click then adds no step', async () => {
  let loaded
  layoutReady.mockReturnValue(new Promise((resolve) => (loaded = resolve)))
  const history = useFlowHistoryStore()
  const nodes = [{ id: 'a', position: { x: 1, y: 2 } }]
  const options = { nodes, edges: [], findNode: find(nodes), findEdge: find([]), history }

  const clicks = [cleanUpWorkspace(options), cleanUpWorkspace(options)]
  nodes[0].position = { x: 30, y: 40 }
  loaded()
  await Promise.all(clicks)
  expect(nodes[0].position).toEqual({ x: 0, y: 0 })
  expect(history.pointerIndex).toBe(0)

  await history.undo()
  expect(nodes[0].position).toEqual({ x: 30, y: 40 })
})
