import { describe, expect, it } from 'vitest'

import { usePromptState } from '../../../src/composables/usePromptState'

describe('usePromptState', () => {
  it('starts closed with the given fields', () => {
    const { state } = usePromptState({ name: '' })
    expect(state.value).toEqual({ visible: false, name: '' })
  })

  it('shows the payload and answers with what resolve is given', async () => {
    const { state, ask, resolve } = usePromptState({ name: '' })
    const answer = ask({ name: 'a' })
    expect(state.value).toEqual({ visible: true, name: 'a' })
    resolve('chosen')
    await expect(answer).resolves.toBe('chosen')
  })

  it('answers an open question with the dismissed value when asked again', async () => {
    const { ask, resolve } = usePromptState({}, { dismissed: 'cancel' })
    const first = ask({ n: 1 })
    const second = ask({ n: 2 })
    await expect(first).resolves.toBe('cancel')
    resolve('ok')
    await expect(second).resolves.toBe('ok')
  })

  it('answers a superseded question null by default, and ignores a resolve with nothing asked', async () => {
    const { ask, resolve } = usePromptState()
    const first = ask()
    ask()
    await expect(first).resolves.toBeNull()
    resolve('late')
    expect(() => resolve('again')).not.toThrow()
  })
})
