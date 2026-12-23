/**
 * Promise wrapper around the shared math worker. Where Workers are unavailable (tests, a failed
 * start), every call runs inline instead, so callers need no separate code path.
 */
import { analyzeMathBatch } from './analyzeMath'
import { createWorkerClient } from '../workerClient'

const requestAnalysis = createWorkerClient({
  createWorker: () => new Worker(new URL('../../workers/mathWorker.js', import.meta.url), { type: 'module' }),
  readError: (error) => new Error(error),
  failedMessage: 'Math worker failed; falling back to main-thread analysis',
  startFailedMessage: 'Could not start math worker; analysing on the main thread',
})

/**
 * Analyzes several pieces of math off the main thread, or inline when the worker is unavailable.
 *
 * @param {Array<{key: string, xml: string}>} items
 * @returns {Promise<Array<{key: string, analysis: import('./analyzeMath').MathAnalysis|null}>>} Results in item order.
 */
export function analyzeBatchInBackground(items) {
  return requestAnalysis({ items }, () => Promise.resolve().then(() => analyzeMathBatch(items)))
}

/**
 * Analyzes one piece of math off the main thread.
 *
 * @param {string} xml - CellML model XML.
 * @returns {Promise<import('./analyzeMath').MathAnalysis|null>}
 */
export async function analyzeInBackground(xml) {
  const [result] = await analyzeBatchInBackground([{ key: '', xml }])
  return result?.analysis ?? null
}
