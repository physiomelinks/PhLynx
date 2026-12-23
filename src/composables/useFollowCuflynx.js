import { onUnmounted, ref, watch } from 'vue'

import { fetchArchive, findServer, localAccess, reportState, waitForModel } from '../services/cuflynxReview'
import { notify } from '../utils/notify'

const RETRY_MS = 5000
/** An answer sooner than this wasn't held by the server, so the next request waits. */
const HELD_MS = 1000

const NOTICES = {
  connected: { type: 'success', title: 'Following CUFLynx', message: 'Models sent from CUFLynx load here.' },
  notFound: { type: 'warning', title: 'CUFLynx not found', message: 'PhLynx will follow it once it is open.' },
  tooOld: { type: 'warning', title: 'CUFLynx is too old to follow', message: 'Update CUFLynx to send models here.' },
  blocked: {
    type: 'warning',
    title: 'PhLynx can’t reach CUFLynx',
    message:
      'With CUFLynx open, turn Follow CUFLynx off and on in Settings, and allow access to this device if the browser ' +
      'asks. If you blocked it before, allow it in the browser’s settings for this site.',
    duration: 10000,
  },
}

/** Resolves after `ms`, or at once when aborted. */
const pause = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish)
  })

/**
 * Loads the models the CUFLynx on this computer sends, while the setting is on.
 *
 * @param {Object} options
 * @param {() => boolean} options.enabled - The Follow CUFLynx setting. Off, nothing is requested.
 * @param {() => boolean} options.isDialogOpen - A model waits until open dialogs, which may be editing the workspace,
 *   close.
 * @param {() => boolean} options.hasUnsavedChanges
 * @param {(options: Object) => Promise<boolean>} options.confirm - From useConfirmDialog.
 * @param {(archive: ArrayBuffer, fileName: string) => Promise<void>} options.load - Replaces the workspace.
 * @returns {{followLoadingMessage: import('vue').Ref<string>}} What is loading, or ''.
 */
export function useFollowCuflynx({ enabled, isDialogOpen, hasUnsavedChanges, confirm, load }) {
  const followLoadingMessage = ref('')
  let controller = null
  let lastNotice = null

  function tell(kind) {
    if (kind !== lastNotice) notify(NOTICES[kind])
    lastNotice = kind
  }

  /** Resolves once no dialog is open, or at once when aborted. */
  function dialogsClosed(title, signal) {
    if (signal.aborted || !isDialogOpen()) return Promise.resolve()
    notify.info({ title: 'A model from CUFLynx is waiting', message: `Close the dialog to load ${title}.`, duration: 6000 })
    return new Promise((resolve) => {
      const finish = () => {
        unwatch()
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const unwatch = watch(isDialogOpen, (open) => {
        if (!open) finish()
      })
      signal.addEventListener('abort', finish)
    })
  }

  /** Loads a model unless the user keeps their unsaved changes or stops following, telling the server each step. */
  async function take(base, { id, title, filename }, signal) {
    if (isDialogOpen() || hasUnsavedChanges()) {
      if (!(await reportState(base, id, 'asking'))) return
      await dialogsClosed(title, signal)
      const accepted =
        signal.aborted ||
        !hasUnsavedChanges() ||
        (await confirm({
          header: 'Load the model from CUFLynx?',
          message: `“${title}” replaces this workspace, which has unsaved changes.`,
          severity: 'warning',
          acceptLabel: 'Load',
          rejectLabel: 'Keep my workspace',
          isRejectDefault: true,
        }))
      if (!accepted || signal.aborted) {
        await reportState(base, id, 'refused')
        return
      }
    }
    if (!(await reportState(base, id, 'loading'))) {
      notify.info({ title: 'Model not loaded', message: `“${title}” was replaced, or another window has it.` })
      return
    }
    followLoadingMessage.value = `Loading ${title}...`
    try {
      const archive = await fetchArchive(base, id)
      if (signal.aborted) {
        await reportState(base, id, 'refused')
        return
      }
      await load(archive, filename)
    } catch (error) {
      notify.error({ title: `Failed to load ${title}`, message: error.message })
      await reportState(base, id, 'failed', error.message)
      return
    } finally {
      followLoadingMessage.value = ''
    }
    notify.success({ title: 'Loaded from CUFLynx', message: title })
    await reportState(base, id, 'loaded')
  }

  /** Takes models from the server until it stops answering. */
  async function serve(base, signal) {
    const handled = new Set()
    while (!signal.aborted) {
      const asked = Date.now()
      const model = await waitForModel(base, signal)
      if (signal.aborted) return
      if (model && !handled.has(model.id)) {
        handled.add(model.id)
        await take(base, model, signal)
      } else if (Date.now() - asked < HELD_MS) {
        await pause(RETRY_MS, signal)
      }
    }
  }

  /**
   * Follows CUFLynx until aborted.
   *
   * @param {AbortSignal} signal
   * @param {boolean} turnedOn - The user has just turned the setting on, so the browser may ask them for access.
   */
  async function follow(signal, turnedOn) {
    let mayPrompt = turnedOn
    while (!signal.aborted) {
      const access = await localAccess()
      if (access === 'denied' || (access === 'prompt' && !mayPrompt)) {
        tell('blocked')
      } else {
        try {
          const { base, isTooOld } = await findServer(signal, access === 'prompt')
          if (base) {
            tell('connected')
            await serve(base, signal)
          } else if (isTooOld) {
            tell('tooOld')
          } else if (turnedOn && access !== 'prompt') {
            tell('notFound')
          }
        } catch (error) {
          if (!signal.aborted) console.warn('Lost CUFLynx; looking for it again.', error)
        }
      }
      // One go at the browser's question: asking again each time it is dismissed would nag.
      mayPrompt = false
      await pause(RETRY_MS, signal)
    }
  }

  function stop() {
    controller?.abort()
    controller = null
    lastNotice = null
  }

  watch(
    enabled,
    (on, wasOn) => {
      stop()
      if (!on) return
      controller = new AbortController()
      void follow(controller.signal, wasOn === false)
    },
    { immediate: true }
  )
  onUnmounted(stop)

  return { followLoadingMessage }
}
