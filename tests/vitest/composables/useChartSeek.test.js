import { defineComponent, reactive } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useChartSeek } from '../../../src/composables/useChartSeek.js'

let wrapper
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

/**
 * Mounts a component seeking on a chart whose drawing starts 10 pixels in, placing values 1:1.
 *
 * @param {Object} [props] - The cursor's mark and the chart's x-axis.
 */
function mountSeek(props = { marker: { value: null }, x: {} }) {
  const onSeek = vi.fn()
  const chart = {
    plot: { posToVal: (position) => position, over: { getBoundingClientRect: () => ({ left: 10 }) } },
  }
  let seek
  const Host = defineComponent({
    setup() {
      seek = useChartSeek(chart, reactive(props), onSeek)
      return () => null
    },
  })
  wrapper = mount(Host)
  return { onSeek, chart, startSeek: seek.startSeek }
}

/**
 * A press on the chart.
 *
 * @param {Object} init
 */
const press = (init) => {
  const event = new MouseEvent('mousedown', { cancelable: true, ...init })
  vi.spyOn(event, 'stopPropagation')
  return event
}

describe('useChartSeek', () => {
  it('follows the pointer from a press with alt held until the button is let go, stopping the press', () => {
    const { onSeek, startSeek } = mountSeek()
    const event = press({ clientX: 12, altKey: true })
    startSeek(event)
    expect(event.defaultPrevented).toBe(true)
    expect(event.stopPropagation).toHaveBeenCalled()
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 15 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 20 }))
    expect(onSeek.mock.calls).toEqual([[2], [5]])
  })

  it('leaves a press without alt, on a chart with no mark, or on a phase plot, to zoom', () => {
    for (const props of [null, { marker: null, x: {} }, { marker: { value: 1 }, x: { isPhase: true } }]) {
      const { onSeek, startSeek } = props ? mountSeek(props) : mountSeek()
      const event = press({ clientX: 12, altKey: !!props })
      startSeek(event)
      expect(event.defaultPrevented).toBe(false)
      expect(onSeek).not.toHaveBeenCalled()
      wrapper.unmount()
      wrapper = null
    }
  })

  it('seeks nowhere without a chart', () => {
    const { onSeek, chart, startSeek } = mountSeek()
    chart.plot = null
    startSeek(press({ clientX: 12, altKey: true }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 15 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(onSeek).not.toHaveBeenCalled()
  })

  it('stops following the pointer as the component unmounts', () => {
    const { onSeek, startSeek } = mountSeek()
    startSeek(press({ clientX: 12, altKey: true }))
    wrapper.unmount()
    wrapper = null
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 15 }))
    expect(onSeek.mock.calls).toEqual([[2]])
  })
})
