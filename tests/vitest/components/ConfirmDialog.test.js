import { defineComponent, h } from 'vue'
import { flushPromises } from '@vue/test-utils'
import ConfirmationService from 'primevue/confirmationservice'
import { afterEach, describe, expect, it } from 'vitest'

import ConfirmDialog from '../../../src/components/dialogs/ConfirmDialog.vue'
import { useConfirmDialog } from '../../../src/composables/useConfirmDialog'
import { mountWithPrime } from '../helpers/mounting.js'

let wrapper
let dialogs
afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

/** Mounts the app's confirm dialog with a host whose dialogs the test calls. */
function mountDialog() {
  const Host = defineComponent({
    setup() {
      dialogs = useConfirmDialog()
      return () => h(ConfirmDialog)
    },
  })
  wrapper = mountWithPrime(Host, { global: { plugins: [ConfirmationService] }, attachTo: document.body })
}

/** Asks a three-way question and clicks one of its buttons. */
async function chooseBy(label) {
  const answer = dialogs.choose({ header: 'Overwrite Math?', message: 'm', acceptLabel: 'Overwrite', extraLabel: 'Save as new component' })
  await flushPromises()
  const buttons = [...document.body.querySelectorAll('.confirm-actions button')]
  expect(buttons.map((button) => button.textContent.trim())).toEqual(['Cancel', 'Save as new component', 'Overwrite'])
  buttons.find((button) => button.textContent.trim() === label).click()
  return answer
}

describe('ConfirmDialog choose', () => {
  it.each([
    ['Overwrite', 'accept'],
    ['Save as new component', 'extra'],
    ['Cancel', 'reject'],
  ])('resolves %s as %s', async (label, choice) => {
    mountDialog()
    expect(await chooseBy(label)).toBe(choice)
  })

  it('focuses Save as new component, never Overwrite, so Enter saves as new', async () => {
    mountDialog()
    dialogs.choose({ header: 'Overwrite Math?', message: 'm', acceptLabel: 'Overwrite', extraLabel: 'Save as new component' })
    await flushPromises()
    const byLabel = (label) =>
      [...document.body.querySelectorAll('.confirm-actions button')].find((button) => button.textContent.trim() === label)
    expect(byLabel('Save as new component').hasAttribute('autofocus')).toBe(true)
    expect(byLabel('Overwrite').hasAttribute('autofocus')).toBe(false)
  })

  it('shows no third button for a plain confirm', async () => {
    mountDialog()
    dialogs.confirm({ header: 'Sure?', message: 'm', acceptLabel: 'Yes', rejectLabel: 'No' })
    await flushPromises()
    expect([...document.body.querySelectorAll('.confirm-actions button')].map((button) => button.textContent.trim())).toEqual(['No', 'Yes'])
  })
})

describe('ConfirmDialog issues', () => {
  it('lists issues, linking those that name an element, and closes on following one', async () => {
    mountDialog()
    const followed = []
    const answer = dialogs.alert({
      header: 'Diagram Has Errors',
      message: "The diagram can't be converted:",
      issues: [
        { key: 'error-0', message: 'no template', elementId: 'ID-1', label: 'R' },
        { key: 'error-1', message: 'no model' },
      ],
      onIssue: (issue) => followed.push(issue.elementId),
    })
    await flushPromises()
    const items = [...document.body.querySelectorAll('.confirm-issues li')]
    expect(items.map((item) => item.textContent.replace(/\s+/g, ' ').trim())).toEqual(['R no template', 'no model'])
    expect(items[1].querySelector('button')).toBeNull()
    items[0].querySelector('.confirm-issue-link').click()
    expect(await answer).toBe(false)
    expect(followed).toEqual(['ID-1'])
  })
})

describe('ConfirmDialog prompt', () => {
  const field = () => document.body.querySelector('.confirm-input input')
  const button = (label) =>
    [...document.body.querySelectorAll('.confirm-actions button')].find((each) => each.textContent.trim() === label)

  it('gives the text typed, its hint following it, and suggests values as it is typed', async () => {
    mountDialog()
    const answer = dialogs.prompt({
      header: 'Import Into Namespace',
      message: 'm',
      value: 'CellML',
      suggestions: ['cardiac_ap'],
      hint: (value) => (value === 'cardiac_ap' ? 'in use' : ''),
      acceptLabel: 'Import',
    })
    await flushPromises()
    expect(field().value).toBe('CellML')
    expect([...document.body.querySelectorAll('datalist option')].map((option) => option.value)).toEqual(['cardiac_ap'])
    expect(document.body.querySelector('.confirm-input-hint')).toBeNull()

    field().value = 'cardiac_ap'
    field().dispatchEvent(new Event('input'))
    await flushPromises()
    expect(document.body.querySelector('.confirm-input-hint').textContent.trim()).toBe('in use')

    button('Import').click()
    expect(await answer).toBe('cardiac_ap')
  })

  it('accepts on Enter, and gives null when cancelled', async () => {
    mountDialog()
    const entered = dialogs.prompt({ header: 'h', message: 'm', value: 'a' })
    await flushPromises()
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(await entered).toBe('a')

    const cancelled = dialogs.prompt({ header: 'h', message: 'm', value: 'a' })
    await flushPromises()
    button('Cancel').click()
    expect(await cancelled).toBeNull()
  })

  it('offers a list to pick from instead of text, when given choices', async () => {
    mountDialog()
    const answer = dialogs.prompt({ header: 'h', message: 'm', value: 'b', choices: [{ label: 'a', value: 'a' }, { label: 'b', value: 'b' }] })
    await flushPromises()
    expect(field()).toBeNull()
    expect(document.body.querySelector('.confirm-input .p-select')).not.toBeNull()
    button('OK').click()
    expect(await answer).toBe('b')
  })
})

describe('ConfirmDialog pickEach', () => {
  const rows = () => [
    { key: 'a', label: 'cell.c_Na', choices: [{ label: 'c_Na (annotation)', value: 'annotation' }, { label: 'conc (label)', value: 'label' }], value: 'annotation' },
    { key: 'b', label: 'cell.V', choices: [{ label: 'V (annotation)', value: 'annotation' }, { label: 'vol (label)', value: 'label' }], value: 'annotation' },
  ]
  const actionButton = (label) => [...document.body.querySelectorAll('.confirm-actions button')].find((b) => b.textContent.trim() === label)

  it('shows a choice per row, each starting at its own value, and gives the choices made', async () => {
    mountDialog()
    const answer = dialogs.pickEach({ header: 'h', message: 'm', acceptLabel: 'Export', rows: rows() })
    await flushPromises()
    const shown = [...document.body.querySelectorAll('.confirm-row')]
    expect(shown.map((row) => row.querySelector('.confirm-row-label').textContent)).toEqual(['cell.c_Na', 'cell.V'])
    const options = (row) => [...row.querySelectorAll('.p-togglebutton')]
    expect(options(shown[0]).map((option) => option.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
    options(shown[1])[1].click()
    await flushPromises()
    actionButton('Export').click()
    expect(await answer).toEqual(new Map([['a', 'annotation'], ['b', 'label']]))
  })

  it('gives null when cancelled', async () => {
    mountDialog()
    const answer = dialogs.pickEach({ header: 'h', message: 'm', rows: rows() })
    await flushPromises()
    actionButton('Cancel').click()
    expect(await answer).toBeNull()
  })
})
