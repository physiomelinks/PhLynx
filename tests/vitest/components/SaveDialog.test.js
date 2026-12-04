// @vitest-environment happy-dom
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/composables/useGA4', () => ({ useGA4: () => ({ trackEvent: vi.fn() }) }))

const SaveDialog = (await import('../../../src/components/SaveDialog.vue')).default

const DialogStub = {
  props: ['visible'],
  emits: ['update:visible'],
  template: '<div v-if="visible"><slot /><slot name="footer" /></div>',
}

let wrapper
afterEach(() => wrapper?.unmount())

function mountDialog(props = {}) {
  wrapper = mount(SaveDialog, {
    props: { modelValue: false, defaultName: 'Model', ...props },
    global: { plugins: [PrimeVue], stubs: { Dialog: DialogStub } },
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
