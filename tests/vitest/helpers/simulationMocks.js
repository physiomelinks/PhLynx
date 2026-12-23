import { vi } from 'vitest'
import { ref } from 'vue'

/**
 * What `useSimulation()` gives, with spies for its actions and a simulation that is never stale.
 *
 * Load it inside a `vi.mock` factory through `await import()`, since the factory is hoisted above ordinary imports.
 *
 * @param {object} [overrides] Members to use instead, such as a `run` the test watches.
 */
export const fakeSimulation = (overrides = {}) => ({
  run: vi.fn(),
  stop: vi.fn(),
  keepCurrent: vi.fn(),
  isStale: ref(false),
  ...overrides,
})

/*
 * The libopencorLoader module's exports with the simulator loaded and ready, so this module can stand in for it:
 * `vi.mock('…/libopencorLoader', () => import('../helpers/simulationMocks.js'))`.
 */
export const libopencor = { status: 'ready' }
export const isSimulatorDown = () => false
