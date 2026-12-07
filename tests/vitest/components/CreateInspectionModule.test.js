import { afterEach, describe, expect, it } from 'vitest'

import CreateInspectionModule from '../../../src/components/dialogs/CreateInspectionModule.vue'
import SanitisedInput from '../../../src/components/SanitisedInput.vue'
import { DialogStub, mountWithPrime } from '../helpers/mounting.js'

let wrapper
afterEach(() => wrapper?.unmount())

async function nameModule(name) {
  wrapper = mountWithPrime(CreateInspectionModule, {
    props: { modelValue: true, existingModules: [{ id: 'm1', name: 'Total' }] },
    global: { stubs: { Dialog: DialogStub } },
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
