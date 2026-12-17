import { reactive } from 'vue'
import { useConfirm } from 'primevue/useconfirm'

/**
 * @typedef {Object} AppConfirmOptions
 * @property {string} message
 * @property {string} [header]
 * @property {'info'|'success'|'warning'|'error'} [severity]
 * @property {string} [acceptLabel] - 'OK' by default.
 * @property {string} [rejectLabel]
 * @property {boolean} [isRejectDefault] - The reject button is the primary one, and focused.
 * @property {Array<{key: string, message: string, elementId?: string, label?: string}>} [issues] - Listed below the
 *   message.
 * @property {(issue: Object) => void} [onIssue] - Follows an issue's element link, which then closes the dialog.
 */

export function useConfirmDialog() {
  const confirm = useConfirm()

  /**
   * Shows the app's dialog. Escape closes only this dialog, as its reject button would, and closing it rejects.
   *
   * @param {AppConfirmOptions} options - Its header, message, severity and accept label.
   * @param {Object} extras - The rest of what this kind of dialog shows: its reject label, and its issues, extra
   *   action, checkbox or field.
   * @param {{accept: Function, reject: Function, extra?: Function}} answers - Called with the user's answer.
   */
  function ask(options, extras, { accept, reject, extra }) {
    confirm.require({
      group: 'app-confirm',
      header: options.header,
      message: options.message,
      severity: options.severity,
      acceptLabel: options.acceptLabel ?? 'OK',
      ...extras,
      closeOnEscape: true,
      accept,
      ...(extra ? { extra } : {}),
      reject,
      onHide: reject,
    })
  }

  /**
   * Asks a question, or with no reject label tells the user something.
   *
   * @param {AppConfirmOptions} options
   * @returns {Promise<boolean>} Whether it was accepted.
   */
  function showConfirm(options) {
    return new Promise((resolve) => {
      ask(
        options,
        {
          rejectLabel: options.rejectLabel,
          isRejectDefault: !!options.isRejectDefault && !!options.rejectLabel,
          issues: options.issues,
          onIssue: options.onIssue,
        },
        { accept: () => resolve(true), reject: () => resolve(false) },
      )
    })
  }

  /**
   * Asks a question with a third, extra action between rejecting and accepting, which is the default: focused, so
   * Enter takes it, while Escape rejects.
   *
   * @param {Object} options - As confirm's, with extraLabel naming the extra action, and remember, where given, the
   *   label of a checkbox below the message, such as 'Remember this choice'.
   * @returns {Promise<'accept'|'extra'|'reject'>} The action chosen; closing the dialog rejects. With remember, it is
   *   `{ action, remember }` instead, remember whether the box was ticked.
   */
  function choose(options) {
    const remember = options.remember ? reactive({ label: options.remember, checked: false }) : null
    const answer = (action) => (remember ? { action, remember: remember.checked } : action)
    return new Promise((resolve) => {
      ask(
        options,
        { rejectLabel: options.rejectLabel ?? 'Cancel', extraLabel: options.extraLabel, issues: options.issues, remember },
        {
          accept: () => resolve(answer('accept')),
          extra: () => resolve(answer('extra')),
          reject: () => resolve(answer('reject')),
        },
      )
    })
  }

  /**
   * Asks for a value: typed, with suggestions, or picked from choices. Enter accepts, Escape cancels.
   *
   * @param {Object} options - As confirm's, with:
   * @param {string} [options.value] - The value it starts with.
   * @param {string[]} [options.suggestions] - Offered as the user types.
   * @param {Array<{label: string, value: string}>} [options.choices] - A list to pick from instead of typing.
   * @param {(value: string) => string} [options.hint] - A note shown under the field as the value changes.
   * @returns {Promise<string|null>} The value, or null when cancelled.
   */
  function prompt(options) {
    const input = reactive({
      value: options.value ?? '',
      suggestions: options.suggestions ?? [],
      choices: options.choices ?? null,
      hint: options.hint ?? null,
    })
    return new Promise((resolve) => {
      ask(
        options,
        { rejectLabel: options.rejectLabel ?? 'Cancel', input },
        { accept: () => resolve(input.value ?? ''), reject: () => resolve(null) },
      )
    })
  }

  /**
   * Asks for one choice per row, each row starting at its own value. Escape cancels.
   *
   * @param {Object} options - As confirm's, with:
   * @param {Array<{key: string, label: string, choices: Array<{label: string, value: string}>, value: string}>}
   *   options.rows - A row's label and the choices offered for it.
   * @returns {Promise<Map<string, string>|null>} Each row's choice by key, or null when cancelled.
   */
  function pickEach(options) {
    const rows = reactive(options.rows.map((row) => ({ ...row })))
    return new Promise((resolve) => {
      ask(
        options,
        { rejectLabel: options.rejectLabel ?? 'Cancel', rows },
        { accept: () => resolve(new Map(rows.map((row) => [row.key, row.value]))), reject: () => resolve(null) },
      )
    })
  }

  /**
   * Tells the user something, with only an accept button.
   *
   * @param {AppConfirmOptions} options - Its reject label is ignored.
   * @returns {Promise<boolean>}
   */
  function alertDialog(options) {
    return showConfirm({ ...options, rejectLabel: undefined })
  }

  return {
    confirm: showConfirm,
    alert: alertDialog,
    choose,
    prompt,
    pickEach,
  }
}
