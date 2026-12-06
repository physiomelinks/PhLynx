import { afterEach, describe, expect, it, vi } from 'vitest'
import { appVersion, appVersionLabel } from '../../../src/utils/appVersion.js'

describe('appVersion', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads the version Vite defines, and marks the label', () => {
    vi.stubGlobal('__APP_VERSION__', '0.7.0')
    vi.stubGlobal('__BUILD_STATE_MARKER__', '-dirty')
    expect(appVersion()).toBe('0.7.0')
    expect(appVersionLabel()).toBe('0.7.0-dirty')
  })

  it('falls back when the version is not defined', () => {
    vi.stubGlobal('__APP_VERSION__', undefined)
    expect(appVersion()).toBe('')
    expect(appVersionLabel()).toBe('Dev')
  })
})
