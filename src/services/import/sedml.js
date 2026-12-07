import { readSolverSettings } from '../simulation/sedParameters'
import { SEDML_L1V3_NS, SEDML_NS } from '../../utils/constants'
import { tryParseXml } from '../../utils/xmlDom'

/**
 * Reads the solver settings of a time course's algorithm.
 *
 * @param {Element} timeCourse - A uniformTimeCourse element.
 * @returns {Object} Some of `{ solver, timeStep, relativeTolerance, absoluteTolerance, maxSteps }`.
 */
function readAlgorithm(timeCourse) {
  const algorithm = [...timeCourse.children].find((child) => child.localName === 'algorithm')
  if (!algorithm) return {}
  const parameters = new Map(
    [...algorithm.getElementsByTagNameNS(algorithm.namespaceURI, 'algorithmParameter')].map((parameter) => [
      parameter.getAttribute('kisaoID'),
      parameter.getAttribute('value'),
    ])
  )
  return readSolverSettings(algorithm.getAttribute('kisaoID'), parameters)
}

export function extractSimDataFromSedml(sedmlData) {
  let simData = {
    startingPoint: null,
    endingPoint: null,
    pointInterval: null,
    initialPoint: null,
  }

  if (sedmlData) {
    const { doc, error } = tryParseXml(sedmlData)
    if (error !== null) {
      throw new Error(`Failed to parse SED-ML XML: ${error}`)
    }

    const sedmlElement = doc.documentElement
    if (sedmlElement?.localName !== 'sedML' || !(sedmlElement?.namespaceURI === SEDML_NS || sedmlElement?.namespaceURI === SEDML_L1V3_NS)) {
      throw new Error(`Invalid SED-ML file: root element is not <sedML> in the expected namespace ( found namespace: ${sedmlElement?.namespaceURI})`)
    }

    simData.sedml = sedmlData

    const simulationSettingsElement = sedmlElement.querySelector('listOfSimulations > uniformTimeCourse')
    if (simulationSettingsElement) {
      simData = {
        initialPoint: parseFloat(simulationSettingsElement.getAttribute('initialTime')),
        startingPoint: parseFloat(simulationSettingsElement.getAttribute('outputStartTime')),
        endingPoint: parseFloat(simulationSettingsElement.getAttribute('outputEndTime')),
        pointInterval: (parseFloat(simulationSettingsElement.getAttribute('outputEndTime')) - parseFloat(simulationSettingsElement.getAttribute('outputStartTime'))) / parseInt(simulationSettingsElement.getAttribute('numberOfSteps'), 10),
        ...readAlgorithm(simulationSettingsElement),
      }
    }
  }

  return simData
}
