/**
 * Runs libCellML operations (operations.js) in the libCellML worker (workers/libcellmlWorker.js), off the main
 * thread. Where Workers are unavailable (tests, a failed start), operations run on the main thread instead, loading
 * libCellML there on first use; requests still pending when the worker fails rerun there.
 */
import { deserialiseError } from './protocol'
import { runOperation } from './operations'
import { loadLibCellML } from '../../utils/cellml/libcellml'
import { createWorkerClient } from '../workerClient'

const requestOperation = createWorkerClient({
  createWorker: () => new Worker(new URL('../../workers/libcellmlWorker.js', import.meta.url), { type: 'module' }),
  readError: deserialiseError,
  failedMessage: 'libCellML worker failed; running on the main thread',
  startFailedMessage: 'Could not start the libCellML worker; running on the main thread',
})

const runInline = (op, args) => loadLibCellML().then((libcellml) => runOperation(libcellml, op, args))

/**
 * Runs a libCellML operation off the main thread.
 *
 * @param {string} op - An operation's name, from operations.js.
 * @param {...*} args - Its arguments after libcellml, as plain data.
 * @returns {Promise<*>} What it returns; rejects with what it throws (name, message and plain-data properties).
 */
export function runLibCellML(op, ...args) {
  return requestOperation({ op, args }, () => runInline(op, args))
}
