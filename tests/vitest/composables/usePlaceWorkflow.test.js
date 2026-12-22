import { afterEach, describe, expect, it, vi } from 'vitest'

const flow = vi.hoisted(() => ({ addNodes: vi.fn(), updateNodeInternals: vi.fn() }))

vi.mock('@vue-flow/core', async (importOriginal) => ({ ...(await importOriginal()), useVueFlow: () => flow }))
vi.mock('../../../src/composables/useWorkflowLayout', () => ({ useWorkflowLayout: () => ({ prepareLayout: async () => {} }) }))
vi.mock('../../../src/stores/workspaceAppearanceStore', () => ({
  useWorkspaceAppearanceStore: () => ({ withConnectionDefaults: (edges) => edges }),
}))

import { usePlaceWorkflow } from '../../../src/composables/usePlaceWorkflow'

describe('usePlaceWorkflow', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it.each([
    ['has the new nodes measured in a hidden tab', true, [[['n1', 'n2']]]],
    ['leaves measuring to vue-flow in a visible tab', false, []],
  ])('%s', async (_, hidden, measured) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
    await usePlaceWorkflow().placeWorkflow({ pendingInstances: [{ id: 'n1' }, { id: 'n2' }], pendingEdges: [] })
    expect(flow.updateNodeInternals.mock.calls).toEqual(measured)
  })
})
