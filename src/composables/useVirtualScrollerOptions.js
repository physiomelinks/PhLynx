import { computed, watch } from 'vue'

import { TABLE_VIRTUAL_SCROLL_MIN_ROWS, TABLE_ROW_HEIGHT_PX } from '../utils/constants'

/**
 * Virtual scrolling for a large DataTable.
 *
 * PrimeVue's scroller renders nothing when re-enabled after being disabled, so pass all rows, not
 * the filtered ones, and bind `tableKey` as the DataTable's key so it remounts when it does toggle.
 * Given the shown rows and the table, it keeps the scroller's rows in step when they shrink.
 *
 * @param {import('vue').Ref<Object[]>} rows - All rows.
 * @param {Object} [options]
 * @param {import('vue').Ref<Object[]>} [options.shownRows] - The rows the table shows.
 * @param {import('vue').Ref<Object>} [options.tableRef] - Template ref of the DataTable.
 * @returns {{ virtualScrollerOptions: import('vue').ComputedRef<Object|undefined>, tableKey: import('vue').ComputedRef<string> }}
 *   The DataTable's `virtualScrollerOptions` and `key`.
 */
export function useVirtualScrollerOptions(rows, { shownRows, tableRef } = {}) {
  const virtualScrollerOptions = computed(() =>
    rows.value.length > TABLE_VIRTUAL_SCROLL_MIN_ROWS ? { itemSize: TABLE_ROW_HEIGHT_PX } : undefined
  )
  const tableKey = computed(() => (virtualScrollerOptions.value ? 'virtual' : 'plain'))

  // The scroller keeps its first row when its rows shrink, and Firefox sends no scroll event to update
  // it, so send one. Only a first row past the new end blanks the table (#791): then go back to the top.
  if (shownRows && tableRef) {
    watch(
      () => shownRows.value.length,
      (length, previousLength) => {
        if (!virtualScrollerOptions.value || length >= previousLength) return
        const scroller = tableRef.value?.getVirtualScrollerRef?.()
        if (!scroller?.$el) return
        if (scroller.first >= length) scroller.scrollToIndex(0)
        scroller.$el.dispatchEvent(new Event('scroll'))
      },
      { flush: 'post' }
    )
  }

  return { virtualScrollerOptions, tableKey }
}
