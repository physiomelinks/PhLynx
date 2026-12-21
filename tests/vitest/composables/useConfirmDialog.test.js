import { beforeEach, describe, expect, it, vi } from 'vitest'

const require = vi.hoisted(() => vi.fn())
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require }) }))

import { useConfirmDialog } from '../../../src/composables/useConfirmDialog.js'

/** The options of the dialog last shown, without its callbacks. */
const shown = () => {
  const { accept, reject, extra, onHide, ...rest } = require.mock.calls.at(-1)[0]
  return rest
}
const answer = (name, ...args) => require.mock.calls.at(-1)[0][name](...args)

describe('useConfirmDialog', () => {
  beforeEach(() => require.mockClear())

  it('confirm shows the question and resolves whether it was accepted', async () => {
    const { confirm } = useConfirmDialog()
    const accepted = confirm({ header: 'H', message: 'M', rejectLabel: 'No', isRejectDefault: true })
    expect(shown()).toEqual({
      group: 'app-confirm',
      header: 'H',
      message: 'M',
      severity: undefined,
      acceptLabel: 'OK',
      rejectLabel: 'No',
      isRejectDefault: true,
      issues: undefined,
      onIssue: undefined,
      closeOnEscape: true,
    })
    answer('accept')
    await expect(accepted).resolves.toBe(true)

    const closed = confirm({ message: 'M' })
    expect(shown().isRejectDefault).toBe(false)
    answer('onHide')
    await expect(closed).resolves.toBe(false)
  })

  it('alert has no reject button', async () => {
    const { alert } = useConfirmDialog()
    const done = alert({ message: 'M', rejectLabel: 'No', acceptLabel: 'Fine' })
    expect(shown()).toMatchObject({ acceptLabel: 'Fine', rejectLabel: undefined, isRejectDefault: false })
    answer('accept')
    await expect(done).resolves.toBe(true)
  })

  it('choose offers an extra action and reports the box ticked', async () => {
    const { choose } = useConfirmDialog()
    const chosen = choose({ message: 'M', extraLabel: 'Both', remember: 'Remember this choice' })
    expect(shown()).toMatchObject({
      rejectLabel: 'Cancel',
      extraLabel: 'Both',
      remember: { label: 'Remember this choice' },
    })
    shown().remember.checked = true
    answer('extra')
    await expect(chosen).resolves.toEqual({ action: 'extra', remember: true })

    const plain = choose({ message: 'M' })
    answer('onHide')
    await expect(plain).resolves.toBe('reject')
  })

  it('prompt resolves the typed value, or null when cancelled', async () => {
    const { prompt } = useConfirmDialog()
    const typed = prompt({ message: 'Name?', value: 'a' })
    expect(shown()).toMatchObject({ rejectLabel: 'Cancel', input: { value: 'a', suggestions: [], choices: null } })
    shown().input.value = 'b'
    answer('accept')
    await expect(typed).resolves.toBe('b')

    const cancelled = prompt({ message: 'Name?' })
    answer('reject')
    await expect(cancelled).resolves.toBeNull()
  })

  it('pickEach resolves each row\'s choice by key, or null when cancelled', async () => {
    const { pickEach } = useConfirmDialog()
    const rows = [{ key: 'k', label: 'L', choices: [{ label: 'a', value: 'a' }, { label: 'b', value: 'b' }], value: 'a' }]
    const picked = pickEach({ message: 'M', rows })
    expect(shown()).toMatchObject({ rejectLabel: 'Cancel', rows: [{ key: 'k', value: 'a' }] })
    shown().rows[0].value = 'b'
    answer('accept')
    await expect(picked).resolves.toEqual(new Map([['k', 'b']]))
    expect(rows[0].value).toBe('a')

    const cancelled = pickEach({ message: 'M', rows })
    answer('reject')
    await expect(cancelled).resolves.toBeNull()
  })
})
