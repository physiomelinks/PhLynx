import ToastEventBus from 'primevue/toasteventbus'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, markRaw } from 'vue'

import { notify } from '../../../src/utils/notify.js'

describe('notify', () => {
  let shown
  const onAdd = (message) => shown.push(message)

  beforeEach(() => {
    shown = []
    ToastEventBus.on('add', onAdd)
  })
  afterEach(() => {
    ToastEventBus.off('add', onAdd)
  })

  it('escapes a message, since the toast shows it as HTML', () => {
    notify.error({ title: 'Load', message: 'Could not read <img src=x onerror=alert(1)> & "it"' })
    expect(shown[0].detail).toBe('Could not read &lt;img src=x onerror=alert(1)&gt; &amp; &quot;it&quot;')
  })

  it('shows each line of a message on its own line', () => {
    notify.warning({ message: 'first <a>\nsecond' })
    expect(shown[0].detail).toBe('first &lt;a&gt;<br>second')
  })

  it('keeps a message built as HTML when asked to', () => {
    notify.info({ message: 'one<br>two', html: true })
    expect(shown[0].detail).toBe('one<br>two')
    expect(shown[0]).not.toHaveProperty('html')
  })

  it('passes a component through untouched', () => {
    const message = markRaw({ render: () => h('span', 'hi') })
    notify.info({ message })
    expect(shown[0].detail).toBe(message)
  })

  it('leaves a missing message out', () => {
    notify.success({ title: 'Saved' })
    expect(shown[0].detail).toBeUndefined()
    expect(shown[0]).toMatchObject({ severity: 'success', summary: 'Saved' })
  })

  it('closes the toast it showed', () => {
    const remove = vi.fn()
    ToastEventBus.on('remove', remove)
    notify.info({ message: 'a' }).close()
    ToastEventBus.off('remove', remove)
    expect(remove).toHaveBeenCalledWith(shown[0])
  })
})
