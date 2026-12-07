import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import PlotHead from '../../../src/components/simulation/PlotHead.vue'


beforeEach(() => setActivePinia(createPinia()))
describe('PlotHead', () => {
  it('shows the title and the unit', () => {
    const wrapper = mount(PlotHead, { props: { title: 'V peak vs g_M', unit: 'mV' } })
    expect(wrapper.element.tagName).toBe('FIGCAPTION')
    expect(wrapper.classes()).toContain('plot-head')
    expect(wrapper.find('.plot-title').text()).toBe('V peak vs g_M')
    expect(wrapper.find('.plot-unit').text()).toBe('mV')
  })

  it('shows the unit as the units dialog does, its name in the hint', () => {
    // With no library loaded, CellML's own units still expand.
    const wrapper = mount(PlotHead, { props: { title: 'v', unit: 'litre' } })
    const unit = wrapper.find('.plot-unit')
    expect(unit.text()).toBe('L')
    expect(unit.attributes('title')).toBe('litre')
  })

  it('shows what its slot gives in place of the title', () => {
    const wrapper = mount(PlotHead, {
      props: { title: 'unused', unit: 'mM' },
      slots: { default: '<span class="part">source/x</span>' },
    })
    expect(wrapper.find('.plot-title .part').text()).toBe('source/x')
    expect(wrapper.find('.plot-title').text()).toBe('source/x')
  })
})
