import ToastEventBus from 'primevue/toasteventbus'

import { escapeHtml } from './escape'

const notifyDuration = (type) => {
  return type === 'info' || type === 'success' ? 1500 : type === 'warning' || type === 'warn' ? 3000 : 4000
}

/**
 * The toast's detail for a message. The toast shows a string as HTML, so plain text is escaped and its lines kept;
 * only a message the caller built as HTML, escaping what it quotes, is shown as it is. A component is shown as one.
 *
 * @param {string|Object|undefined} message
 * @param {boolean} html
 * @returns {string|Object|undefined}
 */
const detailOf = (message, html) => {
  if (typeof message !== 'string' || html) return message
  return escapeHtml(message).replace(/\r?\n/g, '<br>')
}

/**
 * Shows a toast.
 *
 * @param {Object} [options]
 * @param {string} [options.type] - 'info', 'success', 'warning' or 'error'.
 * @param {string} [options.title]
 * @param {string|Object} [options.message] - Plain text, or a component to render.
 * @param {boolean} [options.html=false] - The message is HTML whose quoted values are already escaped.
 * @param {number} [options.duration] - In milliseconds; 0 keeps it until closed.
 * @returns {{ close: () => void }}
 */
export const notify = (options = {}) => {
  const { type, title, message, html = false, duration, ...rest } = options

  const severity = type === 'warning' ? 'warn' : type

  const toastMessage = {
    severity: severity || 'info',
    summary: title,
    detail: detailOf(message, html),
    life: duration ?? notifyDuration(type),
    ...rest,
  }

  ToastEventBus.emit('add', toastMessage)

  return {
    close: () => ToastEventBus.emit('remove', toastMessage),
  }
}

notify.error = (options) => notify({ ...options, type: 'error' })
notify.info = (options) => notify({ ...options, type: 'info' })
notify.success = (options) => notify({ ...options, type: 'success' })
notify.warning = (options) => notify({ ...options, type: 'warning' })
