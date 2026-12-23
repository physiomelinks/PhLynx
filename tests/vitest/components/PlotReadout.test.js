import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import PlotReadout from '../../../src/components/simulation/PlotReadout.vue'

const ROWS = [
  { key: 'a', label: 'source/x', run: 'Live', value: '1.5' },
  { key: 'b', label: '', value: '2' },
]

describe('PlotReadout', () => {
  it('places itself, names the x value, and gives a row per line with its name, run and value', () => {
    const wrapper = mount(PlotReadout, { props: { left: 12, top: 6, heading: '0.5 s', rows: ROWS } })
    expect(wrapper.classes()).toContain('plot-readout')
    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.attributes('style')).toContain('left: 12px')
    expect(wrapper.attributes('style')).toContain('top: 6px')
    expect(wrapper.find('.plot-readout-x').text()).toBe('0.5 s')
    const rows = wrapper.findAll('.plot-readout-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.plot-readout-label').text()).toBe('source/x')
    expect(rows[0].find('.plot-readout-run').text()).toBe('Live')
    expect(rows[0].find('.plot-readout-value').text()).toBe('1.5')
    // A row with no name or run has neither.
    expect(rows[1].find('.plot-readout-label').exists()).toBe(false)
    expect(rows[1].find('.plot-readout-run').exists()).toBe(false)
  })

  it('names the x value with the class given, and draws each row’s swatch by its slot', () => {
    const wrapper = mount(PlotReadout, {
      props: { left: 0, top: 0, heading: 't 1', headingClass: 'plot-readout-time', rows: ROWS },
      slots: { swatch: '<template #swatch="{ row }"><i class="swatch">{{ row.key }}</i></template>' },
    })
    expect(wrapper.find('.plot-readout-time').text()).toBe('t 1')
    expect(wrapper.find('.plot-readout-x').exists()).toBe(false)
    expect(wrapper.findAll('.plot-readout-row > .swatch').map((swatch) => swatch.text())).toEqual(['a', 'b'])
  })
})
