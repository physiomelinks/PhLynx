import { ref } from 'vue'

/**
 * A dialog that asks one question and answers it as a promise. Bind the dialog to `state` (its `visible` and the
 * payload `ask` was given) and call `resolve` from its confirm and cancel handlers. Asking again while a question
 * is open answers the open one with `dismissed` first, so no caller is left waiting.
 *
 * @param {Object} [closed] - The state's fields while nothing is asked, so the dialog's bindings always have values.
 * @param {{dismissed?: *}} [options] - What a superseded question is answered with: null by default.
 * @returns {{
 *   state: import('vue').Ref<Object>,
 *   ask: (payload?: Object) => Promise<*>,
 *   resolve: (value: *) => void,
 * }}
 */
export function usePromptState(closed = {}, { dismissed = null } = {}) {
  const state = ref({ visible: false, ...closed })
  let resolver = null

  function resolve(value) {
    resolver?.(value)
    resolver = null
  }

  function ask(payload = {}) {
    resolve(dismissed)
    state.value = { visible: true, ...payload }
    return new Promise((done) => {
      resolver = done
    })
  }

  return { state, ask, resolve }
}
