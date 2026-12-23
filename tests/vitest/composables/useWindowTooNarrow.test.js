import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

import { useWindowTooNarrow } from '../../../src/composables/useWindowTooNarrow.js'
import ResizeWarningOverlay from '../../../src/components/ResizeWarningOverlay.vue'

/** A media query list whose match the test sets, telling its listeners. */
function fakeQuery(matches) {
  const listeners = new Set()
  return {
    matches,
    addEventListener: (type, listener) => listeners.add(listener),
    removeEventListener: (type, listener) => listeners.delete(listener),
    set(next) {
      this.matches = next
      for (const listener of listeners) listener({ matches: next })
    },
    listeners,
  }
}

let wrapper = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

function mountWith(query) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query),
  )
  let narrow = null
  wrapper = mount(
    defineComponent({
      setup() {
        narrow = useWindowTooNarrow(1000)
        return () => null
      },
    }),
  )
  return narrow
}

describe('useWindowTooNarrow', () => {
  it('follows the window as it is narrowed and widened again, and stops listening once unmounted', async () => {
    const query = fakeQuery(true)
    const { isScreenTooSmall, currentWidth } = mountWith(query)
    expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 1000px)')
    expect(isScreenTooSmall.value).toBe(false)
    query.set(false)
    expect(isScreenTooSmall.value).toBe(true)
    await nextTick()
    expect(currentWidth.value).toBe(window.innerWidth)
    query.set(true)
    expect(isScreenTooSmall.value).toBe(false)
    wrapper.unmount()
    wrapper = null
    expect(query.listeners.size).toBe(0)
  })

  it('starts too narrow where the window already is', () => {
    expect(mountWith(fakeQuery(false)).isScreenTooSmall.value).toBe(true)
  })
})

describe('ResizeWarningOverlay', () => {
  it('shows how far the window is from wide enough', () => {
    const overlay = mount(ResizeWarningOverlay, { props: { show: true, width: 750, needed: 1000 } })
    expect(overlay.find('.resize-warning-meter-fill').attributes('style')).toContain('width: 75%')
    expect(overlay.find('.resize-warning-meter').attributes('aria-label')).toBe(
      'Window is 750 pixels wide, 1000 needed',
    )
    expect(overlay.text()).toContain('1000px needed')
    overlay.unmount()
  })

  it('draws nothing while the window is wide enough', () => {
    const overlay = mount(ResizeWarningOverlay, { props: { show: false, width: 1200, needed: 1000 } })
    expect(overlay.find('.resize-warning-overlay').exists()).toBe(false)
    overlay.unmount()
  })
})
