import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

const mocks = vi.hoisted(() => ({ recordEdit: vi.fn(async (edit) => edit.apply()) }))
vi.mock('../../../src/composables/useNodeDataHistory', () => ({
  useNodeDataHistory: () => ({ recordEdit: mocks.recordEdit }),
}))

import { useEditorPlot } from '../../../src/composables/useEditorPlot.js'
import { replacePlotSelections } from '../../../src/services/simulation/plotSelections'

/** Sets the Plot tab up for node `n1`, which has a saved `v` and `w`. */
function setUp({ rows = [{ name: 'v' }, { name: 'w' }, { name: 'u' }], plotConfig = null } = {}) {
  mocks.recordEdit.mockClear()
  const node = { id: 'n1', data: { name: 'Heart', variables: [{ name: 'v' }, { name: 'w' }] } }
  const nodes = ref([node])
  const simulationSettingsStore = {
    plotConfig,
    setPlotConfig: vi.fn((config) => (simulationSettingsStore.plotConfig = config)),
  }
  const activeTab = ref('plot')
  const rightCollapsed = ref(false)
  const trackedNames = ref([])
  const editableName = ref('Heart')
  const plot = useEditorPlot({
    instance: { id: ref('n1'), initialName: ref('Heart'), name: editableName, node: ref(node), rows: ref(rows) },
    view: { activeTab, rightCollapsed },
    workspace: { nodes, simulationSettingsStore },
    trackedNames,
  })
  const ensureResults = vi.fn()
  plot.simulationPanelRef.value = { ensureResults }
  return { plot, node, activeTab, rightCollapsed, trackedNames, simulationSettingsStore, ensureResults }
}

afterEach(() => vi.useRealTimers())

describe('useEditorPlot', () => {
  it('plots a clicked variable alone while the Plot tab shows, running the model', () => {
    const { plot, ensureResults } = setUp()
    plot.plotClickedVariable('v')
    plot.plotClickedVariable('w')
    expect(plot.editorPlotConfig.value.selections.map((s) => s.variableName)).toEqual(['w'])
    expect(plot.plottedCount.value).toBe(1)
    expect(ensureResults).toHaveBeenCalledTimes(2)
  })

  it('ignores clicks while another tab shows or the panel is collapsed', () => {
    const { plot, activeTab, rightCollapsed } = setUp()
    activeTab.value = 'ports'
    plot.plotClickedVariable('v')
    activeTab.value = 'plot'
    rightCollapsed.value = true
    plot.plotClickedVariable('v')
    expect(plot.plottedCount.value).toBe(0)
  })

  it('says to save first for a variable the saved instance lacks, and clears the note', () => {
    vi.useFakeTimers()
    const { plot } = setUp()
    plot.plotClickedVariable('u')
    expect(plot.plotNotice.value).toBe('Save to plot u')
    plot.plotClickedVariable('unknown')
    plot.plotClickedVariable('new_element', { isUnsaved: true })
    expect(plot.plotNotice.value).toBe('Save to plot new_element')
    vi.advanceTimersByTime(5000)
    expect(plot.plotNotice.value).toBe('')
    plot.plotClickedVariable('u')
    plot.clearPlotNotice()
    expect(plot.plotNotice.value).toBe('')
  })

  it('follows variables joining the plot through the math’s renames', async () => {
    const { plot, trackedNames } = setUp()
    trackedNames.value = [{ name: 'v', savedName: 'v' }]
    plot.plotClickedVariable('w')
    await nextTick()
    expect(trackedNames.value).toEqual([
      { name: 'v', savedName: 'v' },
      { name: 'w', savedName: 'w' },
    ])
    trackedNames.value = [{ name: 'w2', savedName: 'w' }]
    expect(plot.getEditorPlotNames()).toEqual(['w'])
  })

  it('gives the plots under the names a save gives the variables', () => {
    const { plot, node, trackedNames, simulationSettingsStore } = setUp()
    simulationSettingsStore.plotConfig = replacePlotSelections(plot.editorPlotConfig.value, node, { name: 'v' })
    trackedNames.value = [{ name: 'w', savedName: 'v' }]
    expect(plot.renamedPlotEntries()).toEqual([{ name: 'w', groupId: expect.any(String) }])
    const followed = plot.followSavedNames(simulationSettingsStore.plotConfig)
    expect(followed.selections.map((s) => s.variableName)).toEqual(['w'])
  })

  it('adds its plot to the workspace’s plots as one undo step, once', async () => {
    const { plot, simulationSettingsStore } = setUp()
    expect(plot.sendPlotHint.value).toBe('Plot a variable first')
    plot.plotClickedVariable('v')
    expect(plot.sendPlotHint.value).toBe('Add this plot to the workspace’s plots')
    await plot.sendPlotToWorkspace()
    expect(mocks.recordEdit).toHaveBeenCalledWith(expect.objectContaining({ type: 'send-editor-plot', nodeIds: [] }))
    expect(simulationSettingsStore.plotConfig.selections.map((s) => s.variableName)).toEqual(['v'])
    expect(plot.plotNotice.value).toBe('Added to the workspace’s plots')
    await plot.sendPlotToWorkspace()
    expect(mocks.recordEdit).toHaveBeenCalledTimes(1)
    expect(plot.plotNotice.value).toBe('Already in the workspace’s plots')
  })
})
