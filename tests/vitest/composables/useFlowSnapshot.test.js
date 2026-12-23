import { useVueFlow } from '@vue-flow/core'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useFlowSnapshot } from '../../../src/composables/useFlowSnapshot'
import { useLibraryStore } from '../../../src/stores/libraryStore'

const module = (moduleRef) => ({ moduleRef, mathRef: 'pump.cellml:pump', ports: [], variables: [] })
const node = (id, moduleRef) => ({
  id,
  type: 'instance',
  position: { x: 0, y: 0 },
  data: { name: id, moduleRef, mathRef: 'pump.cellml:pump', variables: [], ports: [], handles: [] },
})

describe('useFlowSnapshot', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('lists the rebuilt modules its instances are on, until their real configs replace them', () => {
    const library = useLibraryStore()
    for (const ref of ['pump:a', 'pump:unused']) library.addModule({ ...module(ref), isRebuilt: true })
    library.addModule(module('pump:b'))
    const flowId = 'snapshot-test'
    useVueFlow(flowId).addNodes([node('n1', 'pump:a'), node('n2', 'pump:a'), node('n3', 'pump:b')])
    const { snapshotFlowState } = useFlowSnapshot(flowId)

    expect(JSON.parse(snapshotFlowState()).rebuiltModules).toEqual(['pump:a'])
    library.replaceModule(module('pump:a'))
    expect(JSON.parse(snapshotFlowState())).not.toHaveProperty('rebuiltModules')
  })
})
