/**
 * How simulation settings become SED values, shared by the in-app engine and the SED-ML export so that
 * PhLynx and web OpenCOR run the same simulation.
 */

/**
 * The solvers a simulation can use: CVODE, or a fixed-step method. `kisaoId` names it in SED-ML and
 * `className` in libOpenCOR.
 */
export const SOLVERS = {
  CVODE: { label: 'CVODE', kisaoId: 'KISAO:0000019', className: 'SolverCvode', isFixedStep: false },
  Euler: { label: 'Forward Euler', kisaoId: 'KISAO:0000030', className: 'SolverForwardEuler', isFixedStep: true },
  Heun: { label: 'Heun', kisaoId: 'KISAO:0000301', className: 'SolverHeun', isFixedStep: true },
  RungeKutta2: { label: 'Second-order Runge–Kutta', kisaoId: 'KISAO:0000381', className: 'SolverSecondOrderRungeKutta', isFixedStep: true },
  RungeKutta4: { label: 'Fourth-order Runge–Kutta', kisaoId: 'KISAO:0000032', className: 'SolverFourthOrderRungeKutta', isFixedStep: true },
}

/** The solvers as a Select's options. */
export const SOLVER_OPTIONS = Object.entries(SOLVERS).map(([value, { label }]) => ({ label, value }))

/**
 * Checks whether a solver takes fixed steps; CVODE and unknown solvers don't.
 *
 * @param {string} solver - A key of SOLVERS.
 * @returns {boolean}
 */
export const isFixedStep = (solver) => !!SOLVERS[solver]?.isFixedStep

/**
 * Changes the settings' solver. The time step means a fixed-step solver's step but CVODE's maximum step, so moving
 * between the two starts it afresh: a tenth of the point interval, or no limit.
 *
 * @param {Object} settings - Simulation settings, changed in place.
 * @param {string} solver - A key of SOLVERS.
 */
export function changeSolver(settings, solver) {
  if (isFixedStep(solver) !== isFixedStep(settings.solver)) {
    settings.timeStep = isFixedStep(solver) && settings.pointInterval > 0 ? settings.pointInterval / 10 : 0
  }
  settings.solver = solver
}

/**
 * The solver settings exports always used before they could be changed, and still the defaults: CVODE, a
 * relative and absolute tolerance of 1e-7, at most 500 steps between output points, and no limit on a step (0).
 */
export const DEFAULT_SOLVER_SETTINGS = Object.freeze({ solver: 'CVODE', timeStep: 0, relativeTolerance: 1e-7, absoluteTolerance: 1e-7, maxSteps: 500 })

// The most steps CVODE can be allowed: libOpenCOR holds the number as a 32-bit integer.
export const MAX_SOLVER_STEPS = 2 ** 31 - 1

// The KiSAO id of a fixed-step solver's step.
const FIXED_STEP_KISAO_ID = 'KISAO:0000483'

// The CVODE settings that can be changed, in the order SED-ML has them: each one's KiSAO id, the simulation setting
// it sets and its name in libOpenCOR.
const CVODE_SETTINGS = [
  { kisaoId: 'KISAO:0000209', setting: 'relativeTolerance', name: 'relativeTolerance' },
  { kisaoId: 'KISAO:0000211', setting: 'absoluteTolerance', name: 'absoluteTolerance' },
  { kisaoId: 'KISAO:0000415', setting: 'maxSteps', name: 'maximumNumberOfSteps' },
  { kisaoId: 'KISAO:0000467', setting: 'timeStep', name: 'maximumStep' },
]

// The KiSAO ids of the CVODE settings that can be changed, with the simulation setting each one sets.
const CVODE_SETTING_KISAO_IDS = Object.fromEntries(CVODE_SETTINGS.map(({ kisaoId, setting }) => [kisaoId, setting]))

// The CVODE settings that can't be changed, as written in SED-ML.
const FIXED_CVODE_PARAMETERS = [
  { kisaoId: 'KISAO:0000475', name: 'integrationMethod', value: 'BDF' },
  { kisaoId: 'KISAO:0000476', name: 'iterationType', value: 'Newton' },
  { kisaoId: 'KISAO:0000477', name: 'linearSolver', value: 'Dense' },
  { kisaoId: 'KISAO:0000478', name: 'preconditioner', value: 'Banded' },
  { kisaoId: 'KISAO:0000479', name: 'upperHalfBandwidth', value: '0' },
  { kisaoId: 'KISAO:0000480', name: 'lowerHalfBandwidth', value: '0' },
  { kisaoId: 'KISAO:0000481', name: 'interpolateSolution', value: 'true' },
]

/**
 * Writes a number as SED-ML text, with a two-digit exponent as the export has always written them (1e-07).
 *
 * @param {number} value
 * @returns {string}
 */
export const formatSedNumber = (value) => String(value).replace(/e([+-])(\d)$/, 'e$10$2')

/**
 * Gets the solver settings to run with, taking the defaults for any a settings object lacks. The absolute
 * tolerance a settings object lacks is its relative tolerance, as a SED-ML file giving only one means.
 *
 * @param {Object} settings - Simulation settings.
 * @returns {{solver: string, timeStep: number, relativeTolerance: number, absoluteTolerance: number, maxSteps: number}}
 */
export function resolveSolverSettings(settings) {
  const pick = (name) => settings?.[name] ?? DEFAULT_SOLVER_SETTINGS[name]
  const relativeTolerance = pick('relativeTolerance')
  return {
    solver: pick('solver'),
    timeStep: pick('timeStep'),
    relativeTolerance,
    absoluteTolerance: settings?.absoluteTolerance ?? relativeTolerance,
    maxSteps: pick('maxSteps'),
  }
}

/**
 * Finds what stops the settings from describing a time course to run, if anything: numbers throughout, an end after
 * the start, a positive point interval no longer than the course, and an initial time no later than the start.
 *
 * @param {Object} settings - Simulation settings.
 * @returns {string|null} The problem, or null when there is none.
 */
export function findTimeCourseProblem(settings) {
  const { initialPoint, startingPoint, endingPoint, pointInterval } = settings
  if (![initialPoint, startingPoint, endingPoint, pointInterval].every(Number.isFinite)) {
    return 'Every time in the simulation settings needs a value.'
  }
  if (endingPoint <= startingPoint) return 'The simulation settings need an end after the start.'
  if (pointInterval <= 0) return 'The simulation settings need a point interval above 0.'
  if (pointInterval > endingPoint - startingPoint) {
    return 'The point interval is longer than the time between the start and the end.'
  }
  if (initialPoint > startingPoint) return 'The initial time can’t be after the start.'
  return null
}

/**
 * Finds what stops the solver settings from being used, if anything. A setting a settings object lacks
 * takes its default, but one cleared in Simulation Settings (null) needs a value.
 *
 * @param {Object} settings - Simulation settings.
 * @returns {string|null} The problem, or null when there is none.
 */
export function findSolverSettingsProblem(settings) {
  const solver = SOLVERS[resolveSolverSettings(settings).solver]
  if (!solver) return `The simulation settings name a solver PhLynx doesn’t know: ${settings.solver}.`
  const value = (name) => (settings?.[name] === undefined ? DEFAULT_SOLVER_SETTINGS[name] : settings[name])
  const timeStep = value('timeStep')
  if (solver.isFixedStep) return Number.isFinite(timeStep) && timeStep > 0 ? null : `${solver.label} needs a time step above 0.`
  const relativeTolerance = value('relativeTolerance')
  const absoluteTolerance = settings?.absoluteTolerance === undefined ? relativeTolerance : settings.absoluteTolerance
  const maxSteps = value('maxSteps')
  if (!Number.isFinite(relativeTolerance) || relativeTolerance <= 0) return 'CVODE needs a relative tolerance above 0.'
  if (!Number.isFinite(absoluteTolerance) || absoluteTolerance <= 0) return 'CVODE needs an absolute tolerance above 0.'
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > MAX_SOLVER_STEPS) {
    return `CVODE needs a maximum number of steps from 1 to ${MAX_SOLVER_STEPS}.`
  }
  if (!Number.isFinite(timeStep) || timeStep < 0) return 'CVODE needs a maximum step of 0 or more; 0 means no limit.'
  return null
}

/**
 * Reads the solver settings from a SED-ML algorithm, as buildAlgorithm writes them. A solver PhLynx doesn't
 * offer gives none, and a parameter the algorithm leaves out isn't given.
 *
 * @param {string} kisaoId - The algorithm's KiSAO id.
 * @param {Map<string, string>} parameters - Its parameters' values, by KiSAO id.
 * @returns {Object} Some of `{ solver, timeStep, relativeTolerance, absoluteTolerance, maxSteps }`.
 */
export function readSolverSettings(kisaoId, parameters) {
  const entry = Object.entries(SOLVERS).find(([, solver]) => solver.kisaoId === kisaoId)
  if (!entry) return {}
  const [solverName, solver] = entry
  const settingIds = solver.isFixedStep ? { [FIXED_STEP_KISAO_ID]: 'timeStep' } : CVODE_SETTING_KISAO_IDS
  const settings = { solver: solverName }
  for (const [parameterId, name] of Object.entries(settingIds)) {
    const value = Number.parseFloat(parameters.get(parameterId))
    if (Number.isFinite(value)) settings[name] = value
  }
  return settings
}

/**
 * Builds a simulation's algorithm from its settings: the solver, and its parameters with their KiSAO ids,
 * libOpenCOR's names for them, and their values as SED-ML text.
 *
 * @param {Object} settings - Simulation settings.
 * @returns {{solver: Object, parameters: Array<{kisaoId: string, name: string, value: string}>}}
 */
export function buildAlgorithm(settings) {
  const resolved = resolveSolverSettings(settings)
  const solver = SOLVERS[resolved.solver]
  if (!solver) throw new Error(`Unknown solver '${resolved.solver}'.`)
  if (solver.isFixedStep) {
    return { solver, parameters: [{ kisaoId: FIXED_STEP_KISAO_ID, name: 'step', value: formatSedNumber(resolved.timeStep) }] }
  }
  return {
    solver,
    parameters: [
      ...CVODE_SETTINGS.map(({ kisaoId, setting, name }) => ({ kisaoId, name, value: formatSedNumber(resolved[setting]) })),
      ...FIXED_CVODE_PARAMETERS,
    ],
  }
}

/**
 * Builds a uniform time course from the simulation settings. The times are passed on as given, as the
 * SED-ML export has always written them.
 *
 * @param {{initialPoint: number, startingPoint: number, endingPoint: number, pointInterval: number}} settings
 * @returns {{initialTime: number, outputStartTime: number, outputEndTime: number, numberOfSteps: number}}
 */
export function buildUniformTimeCourse(settings) {
  return {
    initialTime: settings.initialPoint,
    outputStartTime: settings.startingPoint,
    outputEndTime: settings.endingPoint,
    // Web OpenCOR counts steps this way too, so the two give the same points.
    numberOfSteps: Math.floor((settings.endingPoint - settings.startingPoint) / settings.pointInterval),
  }
}
