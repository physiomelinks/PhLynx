import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync('public/coi-config.js', 'utf8')

// Runs public/coi-config.js in a fake window and returns the window.coi it sets.
function loadCoi({ userAgent = 'Mozilla/5.0 Chrome', webdriver = false, stored = {} } = {}) {
  const window = {}
  const navigator = { userAgent, webdriver }
  const localStorage = { getItem: (key) => stored[key] ?? null }
  new Function('window', 'navigator', 'localStorage', source)(window, navigator, localStorage)
  return window.coi
}

describe('coi-config', () => {
  it('registers the service worker in an ordinary browser', () => {
    expect(loadCoi().shouldRegister()).toBe(true)
  })

  it('skips it in an automated browser', () => {
    expect(loadCoi({ webdriver: true }).shouldRegister()).toBe(false)
  })

  it('registers it in an automated browser that opts in', () => {
    const coi = loadCoi({ webdriver: true, stored: { 'phlynx.isolateUnderAutomation': 'true' } })
    expect(coi.shouldRegister()).toBe(true)
  })

  it('skips it in Electron even with the opt-in', () => {
    const coi = loadCoi({ userAgent: 'Mozilla/5.0 Electron/45', stored: { 'phlynx.isolateUnderAutomation': 'true' } })
    expect(coi.shouldRegister()).toBe(false)
  })
})

describe('coi-serviceworker', () => {
  /** Whether the worker answers a page's request itself. */
  function isHandled(address) {
    const listeners = {}
    const self = {
      addEventListener: (type, listener) => (listeners[type] = listener),
      location: { origin: 'https://phlynx.com' },
    }
    const respondWith = vi.fn()
    new Function('window', 'self', 'fetch', readFileSync('public/coi-serviceworker.js', 'utf8'))(
      undefined,
      self,
      () => new Promise(() => {})
    )
    listeners.fetch({ request: { url: address, mode: 'cors' }, respondWith })
    return respondWith.mock.calls.length > 0
  }

  it("leaves requests to this computer's own servers to the page", () => {
    expect(isHandled('http://127.0.0.1:8787/api/health')).toBe(false)
    expect(isHandled('https://phlynx.com/index.html')).toBe(true)
  })
})
