/**
 * Whether any of a view's dialogs is open, as a view that holds its shortcuts while one is needs to know. Each dialog's
 * flag is made here, or tracked where it is kept elsewhere, rather than joined by hand to a list it could be left out
 * of.
 */

import { computed, ref } from 'vue'

/**
 * A view's dialogs.
 *
 * @returns {{dialogFlag: (initial?: boolean) => import('vue').Ref<boolean>, trackDialog: (isOpen: () => boolean) =>
 *   void, isAnyOpen: import('vue').ComputedRef<boolean>}} dialogFlag: a dialog's visible flag, counted;
 *   trackDialog: counts a dialog whose flag is kept elsewhere, as a getter.
 */
export function useOpenDialogs() {
  const flags = []

  function dialogFlag(initial = false) {
    const flag = ref(initial)
    flags.push(flag)
    return flag
  }

  function trackDialog(isOpen) {
    flags.push(computed(isOpen))
  }

  const isAnyOpen = computed(() => flags.some((flag) => flag.value))

  return { dialogFlag, trackDialog, isAnyOpen }
}
