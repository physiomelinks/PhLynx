import { describe, expect, it } from 'vitest'
import { reactive, ref } from 'vue'

import { useOpenDialogs } from '../../../src/composables/useOpenDialogs.js'

describe('useOpenDialogs', () => {
  it('is open while any dialog made or tracked by it is', () => {
    const { dialogFlag, trackDialog, isAnyOpen } = useOpenDialogs()
    const save = dialogFlag()
    const settings = dialogFlag()
    const elsewhere = reactive({ visible: false })
    const child = ref(null)
    trackDialog(() => elsewhere.visible)
    trackDialog(() => !!child.value?.isDialogOpen)
    expect(isAnyOpen.value).toBe(false)
    save.value = true
    expect(isAnyOpen.value).toBe(true)
    save.value = false
    elsewhere.visible = true
    expect(isAnyOpen.value).toBe(true)
    elsewhere.visible = false
    child.value = { isDialogOpen: true }
    expect(isAnyOpen.value).toBe(true)
    child.value = null
    settings.value = true
    expect(isAnyOpen.value).toBe(true)
  })

  it('makes a flag open from the start where asked', () => {
    const { dialogFlag, isAnyOpen } = useOpenDialogs()
    expect(dialogFlag(true).value).toBe(true)
    expect(isAnyOpen.value).toBe(true)
  })
})
