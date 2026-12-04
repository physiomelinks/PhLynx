// @vitest-environment happy-dom
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { useModuleConfigPrompt } from '../../../src/composables/useModuleConfigPrompt.js'
import { buildInstance } from '../../../src/services/import/buildWorkflow.js'
import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { ensureLibCellmlReady } from '../helpers/libcellml-bootstrap.js'

const MATH_REF = 'file:decay'
const XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="decay">
  <component name="decay">
    <variable name="t" units="second" interface="public_and_private"/>
    <variable name="x" units="metre" initial_value="1"/>
    <variable name="k" units="per_second" initial_value="0.5"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/>
        <apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply>
        <apply><times/><apply><minus/><ci>k</ci></apply><ci>x</ci></apply>
      </apply>
    </math>
  </component>
</model>`
const MODULE = {
  moduleRef: 'decay:base',
  mathRef: MATH_REF,
  ports: [{ label: 'p', portType: 'general_ports', variables: ['x'] }],
  variables: [{ name: 'x', value: null, units: 'metre', access: 'access', type: 'variable' }],
}

describe('useModuleConfigPrompt', () => {
  let library, prompt, nodes

  beforeAll(async () => {
    await ensureLibCellmlReady()
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    library = useLibraryStore()
    library.addMath(MATH_REF, XML)
    library.addModule(structuredClone(MODULE))
    const analysis = library.getMathAnalysis(MATH_REF)
    nodes = ['a', 'b'].map((id) => buildInstance(id, id, null, structuredClone(MODULE), [], null, analysis))
    prompt = useModuleConfigPrompt()
  })

  const edit = (id, ports) => ({ node: nodes.find((node) => node.id === id), ports })

  it('asks about a port deleted from a shared module, naming the new config after the instance', async () => {
    const result = prompt.resolvePortEdits([edit('a', [])], nodes)
    await nextTick()
    expect(prompt.configPrompt.value).toMatchObject({ visible: true, moduleRef: 'decay:base', otherCount: 1, newRef: 'decay:a' })
    prompt.resolveConfigPrompt({ action: 'update' })
    expect(await result).toEqual(new Map([['a', { action: 'update' }]]))
  })

  it('makes no change when cancelled', async () => {
    const result = prompt.resolvePortEdits([edit('a', [])], nodes)
    await nextTick()
    prompt.resolveConfigPrompt(null)
    expect(await result).toBeNull()
  })

  it('asks about a library module even when no other instance uses it', async () => {
    const result = prompt.resolvePortEdits([edit('a', [])], [nodes[0]])
    await nextTick()
    expect(prompt.configPrompt.value).toMatchObject({ visible: true, moduleRef: 'decay:base', otherCount: 0 })
    prompt.resolveConfigPrompt({ action: 'new', moduleRef: prompt.configPrompt.value.newRef })
    expect(await result).toEqual(new Map([['a', { action: 'new', moduleRef: 'decay:a' }]]))
  })

  it('numbers the new config past one of the instance’s name already taken', async () => {
    library.addModule({ ...structuredClone(MODULE), moduleRef: 'decay:a' })
    library.addModule({ ...structuredClone(MODULE), moduleRef: 'decay:a_2' })
    prompt.resolvePortEdits([edit('a', [])], nodes)
    await nextTick()
    expect(prompt.configPrompt.value.newRef).toBe('decay:a_3')
    prompt.resolveConfigPrompt(null)
  })

  it('updates a config the instance made, and alone uses, without asking', async () => {
    library.replaceModule({ ...structuredClone(MODULE), source: { kind: 'instance', nodeId: 'a' } })
    expect(await prompt.resolvePortEdits([edit('a', [])], [nodes[0]])).toEqual(new Map([['a', { action: 'update' }]]))
    expect(prompt.configPrompt.value.visible).toBe(false)
  })

  it('asks about a config the instance made once a copy of it uses it too', async () => {
    library.replaceModule({ ...structuredClone(MODULE), source: { kind: 'instance', nodeId: 'a' } })
    const result = prompt.resolvePortEdits([edit('a', [])], nodes)
    await nextTick()
    expect(prompt.configPrompt.value).toMatchObject({ visible: true, otherCount: 1 })
    prompt.resolveConfigPrompt(null)
    expect(await result).toBeNull()
  })

  it('asks directly for the instance editor, naming the module it no longer matches', async () => {
    const answer = prompt.promptModuleConfig(
      { moduleRef: 'decay:new', matchRef: 'decay:base', otherCount: 2, canUpdate: false },
      'a'
    )
    expect(prompt.configPrompt.value).toEqual({
      visible: true,
      moduleRef: 'decay:new',
      matchRef: 'decay:base',
      otherCount: 2,
      canUpdate: false,
      newRef: 'decay:a',
    })
    prompt.resolveConfigPrompt({ action: 'new', moduleRef: 'decay:a' })
    expect(await answer).toEqual({ action: 'new', moduleRef: 'decay:a' })
  })

  it('asks nothing for ports that keep their config', async () => {
    const ports = MODULE.ports.map((port) => ({ ...port, _uid: 'a_1' }))
    expect(await prompt.resolvePortEdits([edit('a', ports), edit('b', MODULE.ports)], nodes)).toEqual(new Map())
  })

  it('checks the other end against the module the first end updated', async () => {
    const result = prompt.resolvePortEdits([edit('a', []), edit('b', [])], nodes)
    await nextTick()
    prompt.resolveConfigPrompt({ action: 'update' })
    expect(await result).toEqual(new Map([['a', { action: 'update' }]]))
  })

  it('counts out an end that moved to a new config, and keeps its name taken', async () => {
    const relabelled = [{ ...MODULE.ports[0], label: 'q' }]
    nodes[1].data.name = 'a'
    const result = prompt.resolvePortEdits([edit('a', []), edit('b', relabelled)], nodes)
    await nextTick()
    prompt.resolveConfigPrompt({ action: 'new', moduleRef: 'decay:a' })
    await nextTick()
    // b is now the library module's only user, which still asks, offering a name past the one a took.
    expect(prompt.configPrompt.value).toMatchObject({ visible: true, moduleRef: 'decay:base', otherCount: 0, newRef: 'decay:a_2' })
    prompt.resolveConfigPrompt({ action: 'update' })
    expect(await result).toEqual(
      new Map([
        ['a', { action: 'new', moduleRef: 'decay:a' }],
        ['b', { action: 'update' }],
      ])
    )
  })
})
