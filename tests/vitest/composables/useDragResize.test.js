// @vitest-environment happy-dom
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useDragResize } from '../../../src/composables/useDragResize.js'

/**
 * Mounts a component that resizes a size from 100, kept between 50 and 200.
 *
 * @param {Object} [options] - More options for useDragResize.
 */
function mountResize(options = {}) {
  const size = ref(100)
  const onCommit = vi.fn()
  let resize
  const Host = defineComponent({
    setup() {
      resize = useDragResize({ size, clamp: (value) => Math.min(200, Math.max(50, value)), onCommit, ...options })
      return () => null
    },
  })
  const wrapper = mount(Host)
  return { size, onCommit, resize, wrapper }
}

/** A pointerdown on a handle, with the element pressed inside it. */
function pointerDown({ clientX = 0, clientY = 0 } = {}) {
  const handle = { setPointerCapture: vi.fn() }
  const pressed = { setPointerCapture: vi.fn() }
  return { event: { clientX, clientY, pointerId: 7, currentTarget: handle, target: pressed }, handle, pressed }
}

const move = (init) => window.dispatchEvent(Object.assign(new Event('pointermove'), init))
const release = () => window.dispatchEvent(new Event('pointerup'))

describe('useDragResize', () => {
  let wrapper
  afterEach(() => wrapper?.unmount())

  it('follows the pointer movement along x since the drag started, within bounds, and commits once it ends', () => {
    const resize = mountResize()
    wrapper = resize.wrapper
    const { event, handle } = pointerDown({ clientX: 10 })
    resize.resize.start(event)
    expect(resize.resize.isDragging.value).toBe(true)
    expect(handle.setPointerCapture).toHaveBeenCalledWith(7)

    move({ clientX: 40 })
    expect(resize.size.value).toBe(130)
    move({ clientX: 500 })
    expect(resize.size.value).toBe(200)
    expect(resize.onCommit).not.toHaveBeenCalled()

    release()
    expect(resize.resize.isDragging.value).toBe(false)
    expect(resize.onCommit).toHaveBeenCalledExactlyOnceWith(200)
    move({ clientX: 0 })
    expect(resize.size.value).toBe(200)
  })

  it('follows y for a vertical handle', () => {
    const resize = mountResize({ axis: 'y' })
    wrapper = resize.wrapper
    resize.resize.start(pointerDown({ clientX: 0, clientY: 20 }).event)
    move({ clientX: 90, clientY: 0 })
    expect(resize.size.value).toBe(80)
  })

  it('takes the size from the pointer position when given one, leaving it be on null', () => {
    const fromPointer = vi.fn((position) => (position < 0 ? null : position * 2))
    const resize = mountResize({ fromPointer })
    wrapper = resize.wrapper
    resize.resize.start(pointerDown({ clientX: 30 }).event)
    move({ clientX: 60 })
    expect(resize.size.value).toBe(120)
    move({ clientX: -5 })
    expect(resize.size.value).toBe(120)
    move({ clientX: 10 })
    expect(resize.size.value).toBe(50)
  })

  it('captures the pointer on the element pressed when asked', () => {
    const resize = mountResize({ captureOn: 'target' })
    wrapper = resize.wrapper
    const { event, handle, pressed } = pointerDown()
    resize.resize.start(event)
    expect(pressed.setPointerCapture).toHaveBeenCalledWith(7)
    expect(handle.setPointerCapture).not.toHaveBeenCalled()
  })

  it('nudges and resets within bounds, committing each', () => {
    const resize = mountResize()
    wrapper = resize.wrapper
    resize.resize.nudge(-80)
    expect(resize.size.value).toBe(50)
    expect(resize.onCommit).toHaveBeenLastCalledWith(50)
    resize.resize.reset(150)
    expect(resize.size.value).toBe(150)
    resize.resize.reset(1000)
    expect(resize.size.value).toBe(200)
    expect(resize.onCommit).toHaveBeenCalledTimes(3)
  })

  it('stops following the pointer once unmounted', () => {
    const resize = mountResize()
    resize.resize.start(pointerDown({ clientX: 0 }).event)
    resize.wrapper.unmount()
    move({ clientX: 40 })
    expect(resize.size.value).toBe(100)
    release()
  })
})
