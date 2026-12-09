import { afterEach, describe, expect, it, vi } from 'vitest'

import { startHeaderDrag } from '../../../src/utils/headerDrag'

/**
 * Builds a fixed window, at (100, 50) and 200 by 100, with a header holding a button.
 *
 * @returns {{element: HTMLElement, header: HTMLElement, button: HTMLElement}}
 */
function makeWindow() {
  const element = document.createElement('div')
  element.style.position = 'fixed'
  const header = document.createElement('div')
  const button = document.createElement('button')
  header.append(button)
  element.append(header)
  document.body.append(element)
  element.getBoundingClientRect = () => {
    const left = parseFloat(element.style.left) || 100
    const top = parseFloat(element.style.top) || 50
    return { left, top, width: 200, height: 100 }
  }
  return { element, header, button }
}

/**
 * Presses on a target, as the header's own listener sees it.
 *
 * @param {HTMLElement} header
 * @param {HTMLElement} target
 * @param {Object} init
 * @returns {PointerEvent}
 */
function press(header, target, init) {
  const event = new MouseEvent('pointerdown', { cancelable: true, bubbles: true, ...init })
  Object.defineProperties(event, { target: { value: target }, currentTarget: { value: header }, pointerId: { value: 1 } })
  return event
}

const move = (header, clientX, clientY) => header.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }))

afterEach(() => (document.body.innerHTML = ''))

describe('startHeaderDrag', () => {
  it('moves the window with the pointer, from where it was grabbed, and stops on release', () => {
    const { element, header } = makeWindow()
    const event = press(header, header, { button: 0, clientX: 110, clientY: 60 })
    expect(startHeaderDrag(event, element)).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    move(header, 310, 160)
    expect([element.style.left, element.style.top]).toEqual(['300px', '150px'])
    header.dispatchEvent(new MouseEvent('pointerup'))
    move(header, 400, 400)
    expect(element.style.left).toBe('300px')
  })

  it('keeps the window on the page', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600)
    const { element, header } = makeWindow()
    startHeaderDrag(press(header, header, { button: 0, clientX: 110, clientY: 60 }), element)
    move(header, -50, -50)
    expect([element.style.left, element.style.top]).toEqual(['0px', '0px'])
    move(header, 2000, 2000)
    expect([element.style.left, element.style.top]).toEqual(['600px', '500px'])
    vi.restoreAllMocks()
  })

  it('leaves a press on a control, or with another button, to itself', () => {
    const { element, header, button } = makeWindow()
    const onControl = press(header, button, { button: 0 })
    expect(startHeaderDrag(onControl, element)).toBe(false)
    expect(onControl.defaultPrevented).toBe(false)
    expect(startHeaderDrag(press(header, header, { button: 2 }), element)).toBe(false)
  })
})
