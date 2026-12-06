import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { mountWithPrime } from '../helpers/mounting.js'

const trackEvent = vi.hoisted(() => vi.fn())
vi.mock('../../../src/composables/useGA4', () => ({ useGA4: () => ({ trackEvent }) }))

const SaveDialog = (await import('../../../src/components/dialogs/SaveDialog.vue')).default

const DialogStub = {
  props: ['visible'],
  emits: ['update:visible'],
  template: '<div v-if="visible"><slot /><slot name="footer" /></div>',
}

let wrapper
afterEach(() => wrapper?.unmount())

function mountDialog(props = {}) {
  wrapper = mountWithPrime(SaveDialog, {
    props: { modelValue: false, defaultName: 'Model', ...props },
    global: { stubs: { Dialog: DialogStub } },
  })
  return wrapper
}

const button = (label) => wrapper.findAll('button').find((b) => b.text() === label)

describe('SaveDialog', () => {
  it('offers the default name each time it opens', async () => {
    mountDialog()
    await wrapper.setProps({ modelValue: true })
    await wrapper.find('input').setValue('Changed')
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ defaultName: 'Renamed', modelValue: true })
    expect(wrapper.find('input').element.value).toBe('Renamed')
  })

  it('confirms with the name and closes', async () => {
    mountDialog({ modelValue: true })
    await nextTick()
    await wrapper.find('input').setValue('Mine')
    await button('Save').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([['Mine']])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it.each([
    ['.json', 'json'],
    ['.omex', 'omex'],
  ])('records the file type of its %s suffix', async (suffix, fileType) => {
    trackEvent.mockClear()
    mountDialog({ modelValue: true, suffix })
    await nextTick()
    await wrapper.find('input').setValue('Mine')
    await button('Save').trigger('click')
    expect(trackEvent).toHaveBeenCalledWith('save_dialog_action', expect.objectContaining({ label: `Filename: Mine${suffix}`, file_type: fileType }))
  })

  it.each([
    ['Cancel', () => button('Cancel').trigger('click')],
    ['the dialog closing itself', () => wrapper.findComponent(DialogStub).vm.$emit('update:visible', false)],
  ])('closes without confirming on %s', async (_, close) => {
    mountDialog({ modelValue: true })
    await nextTick()
    await close()
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })
})
