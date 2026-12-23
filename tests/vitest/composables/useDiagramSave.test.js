import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const mocks = vi.hoisted(() => ({
  convertCelldl: vi.fn(),
  isEquivalent: vi.fn(async () => false),
  findUnitRescales: vi.fn(() => []),
}))
vi.mock('../../../src/services/celldl/convert.js', () => ({
  convertCelldl: mocks.convertCelldl,
  knownUnitsForModule: () => [],
}))
vi.mock('../../../src/services/celldl/documentUri.js', () => ({ mintDocumentUri: (ref) => `urn:${ref}` }))
vi.mock('../../../src/services/libcellml/modelQueries', () => ({ areModelsEquivalentInBackground: mocks.isEquivalent }))
vi.mock('../../../src/services/userModules', () => ({
  groupingUnitsAfterSave: (store, mathRef, model) => ({ componentFile: mathRef.split(':')[0], model: model ?? null }),
}))
vi.mock('../../../src/services/math/analyzeMath', () => ({
  analyzeMathXml: (xml) => ({
    declared: xml === 'new math' ? [{ name: 'q', units: 'fmol' }] : [{ name: 'q', units: 'mole' }],
  }),
}))
vi.mock('../../../src/services/math/unitRescale', async (importOriginal) => ({
  ...(await importOriginal()),
  findUnitRescales: mocks.findUnitRescales,
}))
vi.mock('../../../src/utils/notify', () => ({ notify: { error: vi.fn(), info: vi.fn() } }))

import { useDiagramSave } from '../../../src/composables/useDiagramSave.js'

const MATH_REF = 'rc.celldl:rc'
const SOURCE = { format: 'celldl', document: '<svg>saved</svg>', documentUri: 'urn:rc', elements: {} }
const converted = (overrides = {}) => ({
  ok: true,
  components: [{ name: 'rc', math: 'new math' }],
  unitsModel: '<model name="units"/>',
  elements: { R: { primary: 'v_R' } },
  documentUri: 'urn:rc',
  generator: { name: 'bg2cellml' },
  frameworkVersion: '1.0',
  errors: [],
  warnings: [],
  ...overrides,
})
const FACTOR = { coefficient: 1, power: 15 }

/** Sets up a save of the diagram's module `rc.celldl:rc`, edited unless `isDirty` is false. */
function setUp({
  isDirty = true,
  renamed = null,
  rows = [],
  overwritable = null,
  taken = '',
  overwrite = { name: null },
} = {}) {
  mocks.convertCelldl.mockReset()
  mocks.convertCelldl.mockResolvedValue(converted())
  mocks.isEquivalent.mockReset()
  mocks.isEquivalent.mockResolvedValue(false)
  const store = {
    getMathSource: (ref) =>
      ref === MATH_REF ? SOURCE : ref === 'rc.celldl:other' ? { ...SOURCE, documentUri: 'urn:other' } : null,
    availableMath: new Map([[MATH_REF, 'stored math']]),
    availableUnits: [],
    unitDefinitions: new Map(),
  }
  const celldlHost = {
    compareWithBaseline: vi.fn(async () => ({ isChanged: true, document: '<svg>edited urn:rc</svg>' })),
    highlight: vi.fn(),
    annotations: ref({}),
  }
  const target = {
    renamedDiagramComponent: () => renamed,
    newComponentFile: () => 'rc.celldl',
    overwritableDiagram: vi.fn(() => overwritable),
    isComponentNameTaken: vi.fn(() => taken),
    promptComponentSaveAs: vi.fn(async () => 'rc_named'),
    handleMathOverwrite: vi.fn(async () => overwrite),
  }
  const dialogs = { alert: vi.fn(async () => {}), confirm: vi.fn(async () => true) }
  const showIssueInDiagram = vi.fn()
  let requestId = 1
  const isOpen = ref(true)
  const values = {
    rows: ref(rows),
    pendingValues: ref(new Map()),
    savedDefaults: ref(new Map()),
    trackedNames: ref([]),
    applyToAll: ref(true),
    siblingCount: ref(0),
  }
  const save = useDiagramSave({
    store,
    module: {
      mathRef: ref(MATH_REF),
      componentName: ref('rc'),
      format: ref({ id: 'celldl', editorTab: { errorHeader: 'Diagram Has Errors' } }),
      isDiagramDirty: ref(isDirty),
    },
    values,
    target,
    diagram: { celldlHost, showIssueInDiagram },
    editor: { requestId: () => requestId, isOpen: () => isOpen.value },
    dialogs,
  })
  return { save, store, celldlHost, target, dialogs, values, showIssueInDiagram, isOpen, reload: () => requestId++ }
}

describe('useDiagramSave', () => {
  describe('stageDiagram', () => {
    it('stages nothing for an unedited diagram, or one whose edits were undone', async () => {
      expect(await setUp({ isDirty: false }).save.stageDiagram()).toBeNull()
      const { save, celldlHost } = setUp()
      celldlHost.compareWithBaseline.mockResolvedValue({ isChanged: false })
      expect(await save.stageDiagram()).toBeNull()
    })

    it('converts the edited diagram, asking before it overwrites its module', async () => {
      const { save, target } = setUp()
      const pending = save.stageDiagram()
      expect(save.isConverting.value).toBe(true)
      const staged = await pending
      expect(save.isConverting.value).toBe(false)
      expect(mocks.convertCelldl).toHaveBeenCalledWith('<svg>edited urn:rc</svg>', {
        documentUri: 'urn:rc',
        componentName: 'rc',
        knownUnits: [],
      })
      expect(target.handleMathOverwrite).toHaveBeenCalledWith('rc', { file: 'rc.celldl', mathRef: MATH_REF })
      expect(staged).toMatchObject({ mathRef: MATH_REF, math: 'new math', isEditorDocument: true })
      expect(staged.source).toMatchObject({
        format: 'celldl',
        document: '<svg>edited urn:rc</svg>',
        elements: { R: { primary: 'v_R' } },
      })
    })

    it('replaces only the diagram when the math and units are as stored', async () => {
      const { save, target } = setUp()
      mocks.isEquivalent.mockResolvedValue(true)
      const staged = await save.stageDiagram()
      expect(staged).toMatchObject({ mathRef: MATH_REF, math: null, units: null })
      expect(target.handleMathOverwrite).not.toHaveBeenCalled()
    })

    it('converts again under the new name chosen instead of overwriting', async () => {
      const { save } = setUp({ overwrite: { name: 'rc_2' } })
      mocks.convertCelldl.mockImplementation(async (document, { componentName }) =>
        converted({ components: [{ name: componentName, math: 'new math' }] }),
      )
      const staged = await save.stageDiagram()
      expect(mocks.convertCelldl).toHaveBeenLastCalledWith(
        '<svg>edited urn:rc.celldl:rc_2</svg>',
        expect.objectContaining({ componentName: 'rc_2', documentUri: 'urn:rc.celldl:rc_2' }),
      )
      expect(staged).toMatchObject({ mathRef: 'rc.celldl:rc_2', isEditorDocument: false })
    })

    it('asks for another name when a renamed diagram’s name is taken', async () => {
      const { save, target } = setUp({ renamed: 'Taken', taken: 'A component named "Taken" already exists.' })
      mocks.convertCelldl.mockResolvedValue(converted({ components: [{ name: 'rc_named', math: 'new math' }] }))
      const staged = await save.stageDiagram()
      expect(target.promptComponentSaveAs.mock.calls[0][0]).toMatch(
        /^A component named "Taken" already exists\. Save your diagram/,
      )
      expect(staged.mathRef).toBe('rc.celldl:rc_named')
    })

    it('overwrites another diagram’s module it is renamed to, under its documentUri', async () => {
      const { save, target } = setUp({ renamed: 'other', overwritable: 'rc.celldl:other' })
      mocks.convertCelldl.mockResolvedValue(converted({ components: [{ name: 'other', math: 'new math' }] }))
      const staged = await save.stageDiagram()
      expect(mocks.convertCelldl.mock.calls[0][1].documentUri).toBe('urn:other')
      expect(target.handleMathOverwrite).toHaveBeenCalledWith('other', {
        file: 'rc.celldl',
        mathRef: 'rc.celldl:other',
      })
      expect(staged.mathRef).toBe('rc.celldl:other')
    })

    it('stops on errors, highlighting their elements, and follows an issue’s link', async () => {
      const { save, celldlHost, dialogs, showIssueInDiagram } = setUp()
      const issue = { elementId: 'R', message: 'Bad' }
      mocks.convertCelldl.mockResolvedValue(converted({ ok: false, errors: [issue] }))
      dialogs.alert.mockImplementation(async ({ onIssue }) => onIssue({ elementId: 'R', label: 'R' }))
      expect(await save.stageDiagram()).toBe(false)
      expect(celldlHost.highlight).toHaveBeenCalledWith(['R'])
      expect(dialogs.alert.mock.calls[0][0].header).toBe('Diagram Has Errors')
      expect(showIssueInDiagram).toHaveBeenCalledWith({ elementId: 'R', label: 'R' })
    })

    it('asks about warnings, stopping when declined', async () => {
      const { save, dialogs } = setUp()
      mocks.convertCelldl.mockResolvedValue(converted({ warnings: [{ message: 'Hmm' }] }))
      dialogs.confirm.mockResolvedValue(false)
      expect(await save.stageDiagram()).toBe(false)
      expect(dialogs.confirm.mock.calls[0][0].header).toBe('Diagram Warnings')
    })

    it('drops a conversion the editor closed or reloaded during', async () => {
      const { save, reload } = setUp()
      mocks.convertCelldl.mockImplementation(async () => (reload(), converted()))
      expect(await save.stageDiagram()).toBe(false)
    })

    it('stops when the conversion throws', async () => {
      const { save } = setUp()
      mocks.convertCelldl.mockRejectedValue(new Error('boom'))
      expect(await save.stageDiagram()).toBe(false)
      expect(save.isConverting.value).toBe(false)
    })
  })

  it("gives the rows pending values, and blank rows the diagram's when not staged", () => {
    const { save, values } = setUp({
      rows: [
        { name: 'a', value: '' },
        { name: 'b', value: '' },
        { name: 'c', value: '7' },
      ],
    })
    values.pendingValues.value = new Map([['a', '1']])
    values.savedDefaults.value = new Map([
      ['b', '2'],
      ['c', '3'],
    ])
    save.applyCelldlValues({ isStaged: true })
    expect(values.rows.value.map((row) => row.value)).toEqual(['1', '', '7'])
    save.applyCelldlValues({ isStaged: false })
    expect(values.rows.value.map((row) => row.value)).toEqual(['1', '2', '7'])
  })

  it('renames rows and plotted names a diagram edit renamed, taking values typed for the new names', () => {
    const { save, values } = setUp({
      rows: [
        { name: 'K_old', value: '1' },
        { name: 'x', value: '2' },
      ],
    })
    values.trackedNames.value = [{ name: 'K_old', savedName: 'K_old' }]
    values.pendingValues.value = new Map([['K_new', '5']])
    save.renameCelldlRows(new Map([['K_old', 'K_new']]))
    expect(values.rows.value).toEqual([
      { name: 'K_new', value: '5' },
      { name: 'x', value: '2' },
    ])
    expect(values.trackedNames.value).toEqual([{ name: 'K_new', savedName: 'K_old' }])
  })

  describe('confirmUnitRescales', () => {
    const rescale = { name: 'q', from: 'mole', to: 'fmol', factor: FACTOR }

    it('confirms rescales that change a value, wording whose values change', async () => {
      const { save, dialogs } = setUp({ rows: [{ name: 'q', value: '2', units: 'mole' }] })
      mocks.findUnitRescales.mockReturnValue([rescale])
      const staged = { mathRef: MATH_REF, math: 'new math', units: null }
      expect(await save.confirmUnitRescales(staged, new Map(), new Map())).toEqual([rescale])
      const asked = dialogs.confirm.mock.calls[0][0]
      expect(asked.message).toMatch(/so every instance of the module has its values rescaled/)
      expect(asked.issues).toEqual([{ key: 'q', label: 'q', message: 'mole → fmol, ×10¹⁵' }])
      dialogs.confirm.mockResolvedValue(false)
      expect(await save.confirmUnitRescales(staged, new Map(), new Map())).toBeNull()
    })

    it('asks nothing when no value changes', async () => {
      const { save, dialogs } = setUp({ rows: [{ name: 'q', value: '', units: 'mole' }] })
      mocks.findUnitRescales.mockReturnValue([rescale])
      expect(
        await save.confirmUnitRescales({ mathRef: 'x:y', math: 'new math', units: null }, new Map(), new Map()),
      ).toEqual([rescale])
      expect(dialogs.confirm).not.toHaveBeenCalled()
    })
  })

  it('rescales the rows and the values typed for renamed variables', () => {
    const { save, values } = setUp({ rows: [{ name: 'q', value: '2', units: 'mole' }] })
    values.pendingValues.value = new Map([
      ['q2', '3'],
      ['other', '4'],
    ])
    const rescales = [
      { name: 'q', from: 'mole', to: 'fmol', factor: FACTOR },
      { name: 'q2', from: 'mole', to: 'fmol', factor: FACTOR },
      { name: 'other', from: 'mole', to: 'fmol', factor: FACTOR },
    ]
    save.rescaleInstanceValues(rescales, new Map([['q_old', 'q2']]))
    expect(values.rows.value).toEqual([{ name: 'q', value: '2000000000000000', units: 'fmol' }])
    expect(values.pendingValues.value.get('q2')).toBe('3000000000000000')
    expect(values.pendingValues.value.get('other')).toBe('4')
  })
})
