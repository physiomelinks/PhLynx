/**
 * Sending commands to the CellDL editor (see useCelldlEditorHost) through its `editorCommand` prop, one a tick, and
 * matching each reply to the command waiting for it by the `kind` it was sent with.
 */

import { nextTick } from 'vue'

/**
 * The editor's command channel.
 *
 * @param {import('vue').ShallowRef<Object|null>} command - The command the editor's prop is bound to.
 * @param {number} commandTimeout - How long a command waits for its reply, by default.
 * @returns {{send: (command: Object) => void, sendAwaiting: (make: Function, what: string, timeout?: number) =>
 *   Promise<any>, settle: (reply: Object) => boolean}}
 */
export function createCommandTransport(command, commandTimeout) {
  let commandCount = 0
  // Commands waiting for their reply, by the kind each is sent with. The editor echoes a command's kind only on that
  // command's own reply event, and no kind is used twice, so one map serves every reply event.
  const pending = new Map()

  // Commands sent in one tick would reach the editor's watcher as only the last, so each after the first waits a tick.
  const queued = []
  let isSending = false

  function send(next) {
    if (isSending) return queued.push(next)
    isSending = true
    command.value = next
    nextTick(sendQueued)
  }

  function sendQueued() {
    if (!queued.length) {
      isSending = false
      return
    }
    command.value = queued.shift()
    nextTick(sendQueued)
  }

  /**
   * Sends a command whose reply comes back carrying its `kind`, and waits for that reply.
   *
   * @param {(kind: string) => Object} make - Makes the command for a kind.
   * @param {string} what - Named in the timeout's error.
   * @param {number} [timeout]
   * @returns {Promise<any>}
   */
  function sendAwaiting(make, what, timeout = commandTimeout) {
    const kind = `phlynx-${++commandCount}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(kind)
        reject(new Error(`The CellDL editor didn't ${what} in time`))
      }, timeout)
      pending.set(kind, (reply) => {
        clearTimeout(timer)
        resolve(reply)
      })
      send(make(kind))
    })
  }

  /**
   * Hands a reply to the command waiting for it.
   *
   * @param {{kind?: string}} reply
   * @returns {boolean} Whether a command was waiting for it.
   */
  function settle(reply) {
    const resolve = reply?.kind && pending.get(reply.kind)
    if (!resolve) return false
    pending.delete(reply.kind)
    resolve(reply)
    return true
  }

  return { send, sendAwaiting, settle }
}
