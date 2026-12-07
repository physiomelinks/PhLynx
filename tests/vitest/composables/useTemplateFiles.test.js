import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('../../../src/utils/save', () => ({ downloadJson: vi.fn() }))

import { useTemplateFiles } from '../../../src/composables/useTemplateFiles.js'
import { notify } from '../../../src/utils/notify'
import { downloadJson } from '../../../src/utils/save'

const builtIn = { id: 'cell', name: 'Cell' }
const own = { id: 'local:mine', name: 'Mine', pieces: [] }

/** The composable over a library with one built-in template and one of the user's. */
function setUp({ pieces = [], nodes = [] } = {}) {
  const templateLibrary = {
    library: [builtIn, own],
    localTemplates: [own],
    addLocalTemplate: vi.fn(() => ({ template: { id: 'local:new', name: 'New' }, errors: [], warnings: [] })),
    removeLocalTemplate: vi.fn(),
  }
  const placeTile = vi.fn(async () => {})
  const files = useTemplateFiles({ templateLibrary, piecesStore: { pieces }, nodes: ref(nodes), placeTile })
  return { ...files, templateLibrary, placeTile }
}

const fileOf = (text, name = 'template.json') => new File([text], name, { type: 'application/json' })
const changeEvent = (file) => ({ target: { files: [file], value: 'C:\\fakepath\\template.json' } })

beforeEach(() => vi.clearAllMocks())

describe('useTemplateFiles', () => {
  it('offers the built-in templates, then the user’s, then loading, saving and removing theirs', () => {
    const { addTemplateMenu, placeTile, templateLibrary } = setUp()
    const at = { x: 10, y: 20 }
    const menu = addTemplateMenu(at)
    expect(menu.map((item) => item.label ?? '—')).toEqual([
      'Cell',
      '—',
      'Mine',
      'Load Template File…',
      'Save My Template As File…',
      'Remove from My Templates',
    ])
    menu[0].command()
    expect(placeTile).toHaveBeenCalledWith({ kind: 'template', template: 'cell' }, at)
    menu[4].items[0].command()
    expect(downloadJson).toHaveBeenCalledOnce()
    menu[5].items[0].command()
    expect(templateLibrary.removeLocalTemplate).toHaveBeenCalledWith('local:mine')
  })

  it('adds a template file to the user’s templates and places it where it was asked for', async () => {
    const { loadTemplateFile, onTemplateFile, templateFileInput, templateLibrary, placeTile } = setUp()
    const click = vi.fn()
    templateFileInput.value = { click }
    loadTemplateFile({ x: 5, y: 6 })
    expect(click).toHaveBeenCalledOnce()
    const event = changeEvent(fileOf('{"pieces": []}'))
    await onTemplateFile(event)
    expect(event.target.value).toBe('')
    expect(templateLibrary.addLocalTemplate).toHaveBeenCalledWith({ pieces: [] })
    expect(placeTile).toHaveBeenCalledWith({ kind: 'template', template: 'local:new' }, { x: 5, y: 6 })
  })

  it('says what is wrong with a file that adds nothing', async () => {
    const { addFromFile } = setUp()
    expect(await addFromFile(fileOf('not json', 'bad.json'), vi.fn(), 'template')).toBeNull()
    expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not load bad.json' }))
  })

  it('saves the view’s pieces as a template, leaving out images', () => {
    const pieces = [
      { id: 'a', kind: 'compartment', label: 'A' },
      { id: 'i', kind: 'image', label: 'I' },
    ]
    const { savePiecesAsTemplate } = setUp({ pieces })
    savePiecesAsTemplate()
    const [, text] = downloadJson.mock.calls[0]
    expect(JSON.parse(text).pieces.map((piece) => piece.id)).toEqual(['a'])
    expect(notify.info).toHaveBeenCalledWith(expect.objectContaining({ title: 'Images left out' }))
  })
})
