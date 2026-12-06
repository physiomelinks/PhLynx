/**
 * A stand-in for services/math/mathWorkerClient.js that analyses on the calling thread, for tests in an environment
 * whose Worker can't run the math worker (libOpenCOR's node build defines one):
 * `vi.mock('.../services/math/mathWorkerClient.js', () => import('.../helpers/inlineMathWorkerClient.js'))`.
 */
import { analyzeMathBatch } from '../../../src/services/math/analyzeMath.js'

export const analyzeBatchInBackground = async (items) => analyzeMathBatch(items)

export const analyzeInBackground = async (xml) =>
  (await analyzeBatchInBackground([{ key: '', xml }]))[0]?.analysis ?? null
