import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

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
