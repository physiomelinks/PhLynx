// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it } from 'vitest'

import CreateInspectionModule from '../../../src/components/dialogs/CreateInspectionModule.vue'
import SanitisedInput from '../../../src/components/SanitisedInput.vue'

const DialogStub = { template: '<div><slot /><slot name="footer" /></div>' }

let wrapper
afterEach(() => wrapper?.unmount())

async function nameModule(name) {
  wrapper = mount(CreateInspectionModule, {
    props: { modelValue: true, existingModules: [{ id: 'm1', name: 'Total' }] },
    global: { plugins: [PrimeVue], stubs: { Dialog: DialogStub } },
  })
  await wrapper.findComponent(SanitisedInput).vm.$emit('update:modelValue', name)
}

describe('CreateInspectionModule', () => {
  it.each(['Total', 'total', 'TOTAL'])('refuses "%s" beside an existing "Total"', async (name) => {
    await nameModule(name)
    expect(wrapper.find('.error-text').exists()).toBe(true)
  })

  it('accepts a name no module has', async () => {
    await nameModule('Subtotal')
    expect(wrapper.find('.error-text').exists()).toBe(false)
  })
})
