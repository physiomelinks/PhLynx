/**
 * Keeps a view's results up to date as the model changes: with auto-update on, results gone stale (a parameter,
 * coupling, instance or simulation setting changed since they ran) rerun once the edits pause. The canvas selection
 * is useSelectionAutoRun's to rerun, and sliders are useSliderReruns'. A sweep of a model with ODEs, a time course
 * per point, is too slow to rerun on every edit, so it waits for play.
 *
 * Whether auto-update is on is remembered, never saved with the workspace.
 */
import { onBeforeUnmount, ref, watch } from 'vue'

import { useSimulation } from './useSimulation'
import { isTimeCourseSweep } from '../services/simulation/sweep'
import { useSimulationResultsStore } from '../stores/simulationResultsStore'
import { readJson, writeJson } from '../utils/storage'

const STORAGE_KEY = 'phlynx.autoUpdate'
// How long the edits must pause before a rerun, so typing a value or dragging a coupling runs once.
export const AUTO_UPDATE_SETTLE_MS = 600

const isAutoUpdating = ref(readJson(STORAGE_KEY, false) === true)
watch(isAutoUpdating, (isOn) => writeJson(STORAGE_KEY, isOn))

/**
 * Reruns stale results while auto-update is on and the view is shown.
 *
 * @param {Object} options
 * @param {() => boolean} options.isActive - Whether the view is showing now.
 * @param {import('vue').Ref<boolean>} options.canPlay - Whether play can run.
 * @param {() => void} options.play - Runs what the view's play runs.
 * @returns {{isAutoUpdating: import('vue').Ref<boolean>}} Whether auto-update is on, to show and switch.
 */
export function useAutoUpdate({ isActive, canPlay, play }) {
  const store = useSimulationResultsStore()
  const { isStale } = useSimulation()
  let timer = null

  /** Whether stale results are shown that a rerun would bring up to date now. */
  const isDue = () =>
    isAutoUpdating.value &&
    isActive() &&
    isStale.value &&
    canPlay.value &&
    store.status !== 'running' &&
    !!store.results &&
    !isTimeCourseSweep(store.results)

  /** Waits for the edits to pause, then reruns if still due. */
  function schedule() {
    clearTimeout(timer)
    timer = null
    if (!isDue()) return
    timer = setTimeout(() => {
      timer = null
      if (isDue()) play()
    }, AUTO_UPDATE_SETTLE_MS)
  }

  // A run finishing with the model edited meanwhile is stale at once, and reruns too.
  watch(() => [isAutoUpdating.value, isActive(), isStale.value, canPlay.value, store.status], schedule)
  onBeforeUnmount(() => clearTimeout(timer))

  return { isAutoUpdating }
}
