import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  addNodes: vi.fn(),
  clearWorkspace: vi.fn(),
  prepareLayout: vi.fn(),
  buildWorkflowGraph: vi.fn(),
  notify: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('@vue-flow/core', async (importOriginal) => ({
  ...(await importOriginal()),
  useVueFlow: () => ({ nodes: { value: [] }, addNodes: mocks.addNodes }),
}))
vi.mock('../../../src/utils/notify', () => ({ notify: mocks.notify }))
vi.mock('../../../src/composables/useGA4', () => ({ useGA4: () => ({ trackEvent: vi.fn() }) }))
vi.mock('../../../src/composables/useClearWorkspace', () => ({
  useClearWorkspace: () => ({ clearWorkspace: mocks.clearWorkspace }),
}))
vi.mock('../../../src/composables/useWorkflowLayout', () => ({
  useWorkflowLayout: () => ({ prepareLayout: mocks.prepareLayout }),
}))
vi.mock('../../../src/services/import/buildWorkflow', async (importOriginal) => ({
  ...(await importOriginal()),
  buildWorkflowGraph: mocks.buildWorkflowGraph,
}))

import { useLoadFromInstanceArray } from '../../../src/composables/useLoadFromInstanceArray.js'

describe('useLoadFromInstanceArray', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.prepareLayout.mockResolvedValue(undefined)
  })

  it('builds what it can and tells the user which rows were left out', async () => {
    mocks.buildWorkflowGraph.mockReturnValue({
      pendingInstances: [{ id: 'n1', data: {} }],
      pendingEdges: [],
      problems: ['ghost: no module pump:missing is loaded.'],
    })

    await useLoadFromInstanceArray().loadFromInstanceArray({ instances: [{ name: 'a' }, { name: 'ghost' }] })

    expect(mocks.addNodes).toHaveBeenCalledWith([{ id: 'n1', data: {} }])
    expect(mocks.notify.warning).toHaveBeenCalledWith({
      title: 'Instances Left Out',
      message: 'ghost: no module pump:missing is loaded.',
    })
    expect(mocks.notify.error).not.toHaveBeenCalled()
  })

  it('warns of nothing when every row is built', async () => {
    mocks.buildWorkflowGraph.mockReturnValue({
      pendingInstances: [{ id: 'n1', data: {} }],
      pendingEdges: [],
      problems: [],
    })

    await useLoadFromInstanceArray().loadFromInstanceArray({ instances: [{ name: 'a' }] })

    expect(mocks.notify.warning).not.toHaveBeenCalled()
  })

  it('tells the user the problems with the connections until closed, once the import is laid out', async () => {
    mocks.buildWorkflowGraph.mockReturnValue({
      pendingInstances: [{ id: 'n1', data: {} }],
      pendingEdges: [],
      problems: [],
      warnings: ['a → b: no ports with matching labels.'],
    })

    await useLoadFromInstanceArray().loadFromInstanceArray({ instances: [{ name: 'a' }] })

    expect(mocks.notify.warning).toHaveBeenCalledWith({
      title: 'Connection Problems',
      message: "1 problem with the file's connections:\na → b: no ports with matching labels.",
      duration: 0,
    })
  })

  it('rethrows a failure for the caller to report, without a notice of its own', async () => {
    mocks.buildWorkflowGraph.mockImplementation(() => {
      throw new Error('boom')
    })

    await expect(useLoadFromInstanceArray().loadFromInstanceArray({ instances: [{ name: 'a' }] })).rejects.toThrow('boom')

    expect(mocks.notify.error).not.toHaveBeenCalled()
  })
})
