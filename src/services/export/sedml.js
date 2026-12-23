import { buildUniformTimeCourse } from '../simulation/sedParameters'
import { algorithmElement, element, sedmlDocument, timeCourseElement, writeDocument } from './sedmlXml'

/**
 * Writes the SED-ML document for a model and its simulation settings. A model with ODEs runs a uniform course over
 * its variable of integration, with its solver (SED-ML calls it a time course whatever the VoI is); one without is a
 * steady state, solved once, as libOpenCOR writes it.
 *
 * @param {Object} simData - Simulation settings (simulationSettingsStore.simulationSettings).
 * @param {string} [cellmlFileName='model.cellml']
 * @param {{isSteadyState?: boolean}} [options] - isSteadyState: the model has no ODEs, so it is solved once
 *   rather than over a variable of integration, and the course settings don't apply.
 * @returns {string}
 */
export function generateSedmlData(simData, cellmlFileName = 'model.cellml', { isSteadyState = false } = {}) {
  const simulation = isSteadyState
    ? element('steadyState', { id: 'simulation1' })
    : timeCourseElement('simulation1', buildUniformTimeCourse(simData), [algorithmElement(simData)])
  return writeDocument(
    sedmlDocument({
      model: { id: 'model1', source: cellmlFileName },
      simulations: [simulation],
      tasks: [element('task', { id: 'task1', modelReference: 'model1', simulationReference: 'simulation1' })],
    })
  )
}
