import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import PlotHead from '../../../src/components/simulation/PlotHead.vue'

describe('PlotHead', () => {
  it('shows the title and the unit', () => {
    const wrapper = mount(PlotHead, { props: { title: 'V peak vs g_M', unit: 'mV' } })
    expect(wrapper.element.tagName).toBe('FIGCAPTION')
    expect(wrapper.classes()).toContain('plot-head')
    expect(wrapper.find('.plot-title').text()).toBe('V peak vs g_M')
    expect(wrapper.find('.plot-unit').text()).toBe('mV')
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
