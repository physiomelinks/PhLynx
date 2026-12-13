import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const mocks = vi.hoisted(() => ({ componentNames: vi.fn() }))
vi.mock('../../../src/services/libcellml/modelQueries', () => ({
  getModelComponentNamesInBackground: mocks.componentNames,
}))
vi.mock('../../../src/utils/notify', () => ({ notify: { error: vi.fn() } }))

import { useComponentSaveTarget } from '../../../src/composables/useComponentSaveTarget.js'
import { NEW_MODULE_MATH_REF } from '../../../src/utils/constants'
import { notify } from '../../../src/utils/notify'

const MATH = (name) => `<model><component name="${name}"/></model>`

/** Sets the save target up for an instance on `mathRef`, with other instances `siblings` on the same math. */
function setUp({
  mathRef = 'heart.cellml:pump',
  format = 'cellml',
  math = ['heart.cellml:pump', 'heart.cellml:Valve', 'heart.cellml:drawn'],
  sources = { 'heart.cellml:drawn': { format: 'celldl' } },
  siblings = [],
  applyToAll = true,
  isDiagramRenamable = false,
  choice = 'accept',
} = {}) {
  const [file, name] = mathRef.split(':')
  const store = {
    availableMath: new Map(math.map((ref) => [ref, MATH(ref.split(':')[1])])),
    getMathSource: (ref) => sources[ref] ?? null,
  }
  const choose = vi.fn(async () => choice)
  const typedName = ref(name)
  const target = useComponentSaveTarget({
    store,
    module: {
      mathRef: ref(mathRef),
      componentName: ref(name),
      componentFile: ref(file),
      format: ref({ id: format }),
      isDiagramRenamable: ref(isDiagramRenamable),
      typedName,
    },
    instance: {
      name: ref('my_instance'),
      applyToAll: ref(applyToAll),
      siblings: ref(siblings),
      otherNodesOn: (ref) => (ref === mathRef ? siblings : []),
    },
    choose,
  })
  return { target, choose, typedName }
}

/** Answers the Save As prompt the target asks, once it asks. */
async function answerSaveAs(target, name) {
  await vi.waitFor(() => expect(target.saveAs.value.visible).toBe(true))
  const asked = { ...target.saveAs.value }
  target.resolveSaveAs(name)
  return asked
}

describe('useComponentSaveTarget', () => {
  it("refuses a template's name, the edited component's and one its grouping has, ignoring case", () => {
    const { target } = setUp()
    expect(target.isComponentNameTaken('new_module', { file: 'heart.cellml' })).toMatch(/is a template/)
    expect(target.isComponentNameTaken('PUMP', { file: 'heart.cellml' })).toBe(
      'A component named "PUMP" already exists.',
    )
    expect(target.isComponentNameTaken('valve', { file: 'heart.cellml' })).toMatch(/already exists/)
    expect(target.isComponentNameTaken('valve', { file: 'other.cellml' })).toBe('')
  })

  it("puts a new component in its math's grouping, or the template's in the user modules", () => {
    expect(setUp().target.newComponentFile()).toBe('heart.cellml')
    const template = setUp({ mathRef: NEW_MODULE_MATH_REF, format: 'celldl' }).target
    expect(template.newComponentFile()).toBe('User_Modules.celldl')
    expect(template.newComponentFile(false)).toBe('User_Modules.cellml')
  })

  it('asks Save As for a name, offering the instance’s sanitised', async () => {
    const { target } = setUp()
    const answer = target.promptComponentSaveAs('Why')
    const asked = await answerSaveAs(target, 'pump_2')
    expect(asked).toMatchObject({ message: 'Why', initialName: 'my_instance', file: 'heart.cellml' })
    expect(await answer).toBe('pump_2')
  })

  describe('handleMathOverwrite', () => {
    it('overwrites on Overwrite, counting the other instances', async () => {
      const { target, choose } = setUp({ siblings: ['n2', 'n3'] })
      expect(await target.handleMathOverwrite('pump')).toEqual({ name: null })
      expect(choose.mock.calls[0][0].message).toBe(
        '"pump" already exists. This will affect 2 other instances. Overwrite it, or save your changes as a new component?',
      )
    })

    it('asks for a new name on "Save as new component", and cancels on Cancel', async () => {
      const { target } = setUp({ choice: 'extra' })
      const answer = target.handleMathOverwrite('pump')
      const asked = await answerSaveAs(target, 'pump_b')
      expect(asked.initialName).toBe('pump')
      expect(await answer).toEqual({ name: 'pump_b' })
      expect(await setUp({ choice: 'reject' }).target.handleMathOverwrite('pump')).toBeNull()
    })

    it('never overwrites math other instances use while unticked, asking for a name straight away', async () => {
      const { target, choose } = setUp({ siblings: ['n2'], applyToAll: false })
      const answer = target.handleMathOverwrite('pump')
      const asked = await answerSaveAs(target, null)
      expect(asked.message).toMatch(/^1 other instance uses pump\. /)
      expect(asked.isTaken('pump')).toBe('"pump" is used by the other instances.')
      expect(await answer).toBeNull()
      expect(choose).not.toHaveBeenCalled()
    })
  })

  it("names a diagram's module by the component name typed, when renamable", () => {
    const { target, typedName } = setUp({ mathRef: 'heart.celldl:pump', format: 'celldl', isDiagramRenamable: true })
    expect(target.renamedDiagramComponent()).toBeNull()
    expect(target.diagramPreviewRef.value).toBe('heart.celldl:pump')
    typedName.value = 'pump_2'
    expect(target.renamedDiagramComponent()).toBe('pump_2')
    expect(target.diagramPreviewRef.value).toBe('heart.celldl:pump_2')
  })

  it("overwrites only another diagram's module in the grouping", () => {
    const { target } = setUp()
    expect(target.overwritableDiagram('drawn')).toBe('heart.cellml:drawn')
    expect(target.overwritableDiagram('Valve')).toBeNull()
    expect(target.overwritableDiagram('pump')).toBeNull()
    expect(target.overwritableDiagram('absent')).toBeNull()
  })

  describe('resolveMathTarget', () => {
    it('writes a new name to its own reference, and asks before overwriting stored math', async () => {
      const { target, choose } = setUp()
      mocks.componentNames.mockResolvedValueOnce(['pump_new'])
      expect(await target.resolveMathTarget('m', null)).toEqual({
        mathRef: 'heart.cellml:pump_new',
        math: 'm',
        layout: null,
      })
      mocks.componentNames.mockResolvedValueOnce(['pump'])
      expect(await target.resolveMathTarget('m', null)).toEqual({
        mathRef: 'heart.cellml:pump',
        math: 'm',
        layout: null,
      })
      expect(choose).toHaveBeenCalledTimes(1)
    })

    it('asks for another name where the grouping has the name in another case', async () => {
      const { target } = setUp()
      mocks.componentNames.mockResolvedValueOnce(['valve'])
      const answer = target.resolveMathTarget(MATH('valve'), null)
      const asked = await answerSaveAs(target, 'valve_2')
      expect(asked.message).toMatch(/^A component named "valve" already exists/)
      const saved = await answer
      expect(saved.mathRef).toBe('heart.cellml:valve_2')
    })

    it("saves the template's math as a new component", async () => {
      const { target } = setUp({ mathRef: NEW_MODULE_MATH_REF, math: [NEW_MODULE_MATH_REF] })
      mocks.componentNames.mockResolvedValueOnce(['new_module'])
      const answer = target.resolveMathTarget(MATH('new_module'), null)
      const asked = await answerSaveAs(target, 'mine')
      expect(asked).toMatchObject({ file: 'User_Modules.cellml' })
      expect(asked.message).toMatch(/is the template new instances start from/)
      expect(asked.message).toMatch(/Saving adds a new module to the library\. If this is meant to be another instance/)
      expect((await answer).mathRef).toBe('User_Modules.cellml:mine')
    })

    it('stops without a component name', async () => {
      const { target } = setUp()
      mocks.componentNames.mockResolvedValueOnce([])
      expect(await target.resolveMathTarget('m', null)).toBeNull()
      expect(notify.error).toHaveBeenCalled()
    })
  })
})
