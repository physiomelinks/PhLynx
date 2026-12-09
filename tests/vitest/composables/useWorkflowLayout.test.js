import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ onNodesInitialized: vi.fn(), addEdges: vi.fn() }))

vi.mock('@vue-flow/core', async (importOriginal) => ({
  ...(await importOriginal()),
  useVueFlow: () => ({
    onNodesInitialized: mocks.onNodesInitialized,
    addEdges: mocks.addEdges,
    updateNodeInternals: vi.fn(),
    fitView: vi.fn(),
  }),
}))
vi.mock('../../../src/stores/historyStore', () => ({ useFlowHistoryStore: () => ({ clear: vi.fn() }) }))
vi.mock('../../../src/services/layouts/cytoscape', () => ({ runFcoseLayout: vi.fn() }))
vi.mock('../../../src/services/layouts/rescale', () => ({ runRescaleLayout: vi.fn() }))
vi.mock('../../../src/utils/handles', () => ({ reorganiseHandles: vi.fn() }))

import { useWorkflowLayout } from '../../../src/composables/useWorkflowLayout.js'
import { runFcoseLayout } from '../../../src/services/layouts/cytoscape'
import { reorganiseHandles } from '../../../src/utils/handles'

describe('useWorkflowLayout', () => {
  it('resolves at once when no nodes are about to be added', async () => {
    const { prepareLayout } = useWorkflowLayout()

    await expect(prepareLayout([], null, 0)).resolves.toBeUndefined()
  })

  it('stays unarmed after a zero-node call, so a later nodes-initialised event lays nothing out', async () => {
    const { prepareLayout } = useWorkflowLayout()
    const onInitialized = mocks.onNodesInitialized.mock.calls.at(-1)[0]

    prepareLayout([{ id: 'e1' }], null, 0)
    await onInitialized([{ id: 'n1' }])

    expect(mocks.addEdges).not.toHaveBeenCalled()
  })

  it('lays out only the nodes it was armed for, leaving the rest of the workspace where it is', async () => {
    vi.useFakeTimers()
    try {
      const { prepareLayout } = useWorkflowLayout()
      const onInitialized = mocks.onNodesInitialized.mock.calls.at(-1)[0]
      const edges = [{ id: 'e1', source: 'n1', target: 'n2' }]
      const earlier = { id: 'old', position: { x: 0, y: 0 } }
      const added = [
        { id: 'n1', style: { opacity: 0 } },
        { id: 'n2', style: { opacity: 0 } },
      ]

      const done = prepareLayout(edges, null, 2, new Set(['n1', 'n2']))
      const handled = onInitialized([earlier, ...added])
      await vi.runAllTimersAsync()
      await handled
      await done

      expect(runFcoseLayout).toHaveBeenCalledWith(added, edges)
      expect(reorganiseHandles).toHaveBeenCalledWith(added, edges)
    } finally {
      vi.useRealTimers()
    }
  })
})
