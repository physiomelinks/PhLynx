import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const confirm = vi.fn()
vi.mock('../../../src/composables/useConfirmDialog', () => ({ useConfirmDialog: () => ({ confirm }) }))

const { useDraftCloseGuard } = await import('../../../src/composables/useDraftCloseGuard')

describe('useDraftCloseGuard', () => {
  let draft, close, guard

  beforeEach(() => {
    confirm.mockReset()
    draft = ref({ a: 1 })
    close = vi.fn()
    guard = useDraftCloseGuard(() => draft.value, { message: 'Lose them?', close })
  })

  it('closes without asking while the draft is as it was', async () => {
    expect(guard.hasChanges.value).toBe(false)
    await guard.requestClose()
    expect(confirm).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  })

  it('asks before discarding changes, and stays open when told to keep editing', async () => {
    draft.value = { a: 2 }
    expect(guard.hasChanges.value).toBe(true)
    confirm.mockResolvedValueOnce(false)
    await guard.requestClose()
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ header: 'Discard unsaved changes?', message: 'Lose them?' }),
    )
    expect(close).not.toHaveBeenCalled()
    confirm.mockResolvedValueOnce(true)
    await guard.requestClose()
    expect(close).toHaveBeenCalledOnce()
  })

  it('takes the draft as unchanged once marked saved', async () => {
    draft.value = { a: 3 }
    guard.markSaved()
    expect(guard.hasChanges.value).toBe(false)
    await guard.requestClose()
    expect(confirm).not.toHaveBeenCalled()
  })
})
