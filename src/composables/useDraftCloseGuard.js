import { computed, ref } from 'vue'

import { useConfirmDialog } from './useConfirmDialog'

/**
 * Guards a dialog that edits a draft: closing with changes since it opened, or since it last saved, asks first
 * whether to discard them. Changes are found by comparing the draft's JSON.
 *
 * @param {() => *} getDraft - What Save would write.
 * @param {{message: string, close: () => void}} options - The confirm's message, and how the dialog closes.
 * @returns {{
 *   hasChanges: import('vue').ComputedRef<boolean>,
 *   markSaved: () => void,
 *   requestClose: () => Promise<void>,
 * }} markSaved takes the draft as it is now as unchanged: call it once the draft is set up on opening, and on Save.
 */
export function useDraftCloseGuard(getDraft, { message, close }) {
  const { confirm } = useConfirmDialog()
  const savedSignature = ref(JSON.stringify(getDraft()))
  const hasChanges = computed(() => JSON.stringify(getDraft()) !== savedSignature.value)

  function markSaved() {
    savedSignature.value = JSON.stringify(getDraft())
  }

  /** Closes, asking first when there are unsaved changes. */
  async function requestClose() {
    if (hasChanges.value) {
      const shouldDiscard = await confirm({
        header: 'Discard unsaved changes?',
        message,
        severity: 'warning',
        acceptLabel: 'Discard',
        rejectLabel: 'Keep Editing',
      })
      if (!shouldDiscard) return
    }
    close()
  }

  return { hasChanges, markSaved, requestClose }
}
