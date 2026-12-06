/**
 * Adds a protocol's drivers (see services/protocol/libopencorEngine/protocolDrivers.js) to a flattened CellML model: each computes
 * the parameter it drives, which loses its own value.
 */
import { writeDriverMathML } from '../protocol/libopencorEngine/protocolDrivers'
import { PHLYNX_ENVIRONMENT_COMPONENT_ID } from '../../utils/constants'
import { splitReportedName } from '../../utils/variableKeys'

// What PhLynx called its environment before it gave it an id.
const LEGACY_ENVIRONMENT_COMPONENT_NAME = 'environment'

export const DRIVER_COMPONENT = 'protocol_drivers'

// The clock a protocol's export plots against: experiment_time is the model's time less time_offset, which each run
// of the protocol sets, so that it reads 0 at the end of the warm-up and carries on across sub-experiments.
export const CLOCK_COMPONENT = 'protocol_clock'
export const CLOCK_OFFSET = `${CLOCK_COMPONENT}/time_offset`
export const CLOCK_TIME = `${CLOCK_COMPONENT}/experiment_time`

/**
 * Names a driver's variables in the model.
 *
 * @param {{name: string}} driver
 * @returns {{output: string, selector: string, value: string}}
 */
export const nameDriverVariables = ({ name }) => ({ output: name, selector: `${name}_selector`, value: `${name}_value` })

/**
 * Lists a variable and every variable equivalent to it.
 *
 * @param {Object} variable - A libcellml Variable.
 * @param {Array} handles - Collects the handles to free.
 * @returns {Array<Object>}
 */
function findEquivalenceSet(variable, handles) {
  const found = [variable]
  const seen = new Set([`${variable.parent().name()}/${variable.name()}`])
  for (let index = 0; index < found.length; index++) {
    const current = found[index]
    for (let i = 0; i < current.equivalentVariableCount(); i++) {
      const equivalent = current.equivalentVariable(i)
      handles.push(equivalent)
      const parent = equivalent.parent()
      handles.push(parent)
      const key = `${parent.name()}/${equivalent.name()}`
      if (seen.has(key)) continue
      seen.add(key)
      found.push(equivalent)
    }
  }
  return found
}

// A protocol follows the model's variable of integration (VoI), which a model without ODEs doesn't have.
export const NO_CLOCK = 'The model has no variable of integration for a protocol to follow.'

/**
 * Finds the model's variable of integration (VoI): the one variable of the environment PhLynx added (found by its id,
 * or by its old name in an older export), named and in units as the model's
 * first ODE has it (see the flattening in utils/cellml.js).
 *
 * @param {Object} model - A libcellml Model.
 * @param {Function} keep - Keeps a handle to free, and gives it back.
 * @returns {Object|null} The variable, or null for a model without one.
 */
function findClock(model, keep) {
  let environment = null
  for (let i = 0; i < model.componentCount() && !environment; i++) {
    const component = keep(model.componentByIndex(i))
    if (component.id() === PHLYNX_ENVIRONMENT_COMPONENT_ID) environment = component
  }
  // A module called environment has an id, its instance's name, so only an older export's environment matches.
  if (!environment) {
    const legacy = keep(model.componentByName(LEGACY_ENVIRONMENT_COMPONENT_NAME, true))
    if (legacy && !legacy.id()) environment = legacy
  }
  return environment?.variableCount() ? keep(environment.variableByIndex(0)) : null
}

/**
 * Adds a variable to a component.
 *
 * @param {Object} libcellml
 * @param {Object} component
 * @param {{name: string, units: string, initialValue?: string}} definition
 * @returns {Object} The variable, to free.
 */
function addVariable(libcellml, component, { name, units, initialValue }) {
  const variable = new libcellml.Variable()
  variable.setName(name)
  variable.setUnitsByName(units)
  variable.setInterfaceTypeByString('public')
  if (initialValue != null) variable.setInitialValueByString(initialValue)
  component.addVariable(variable)
  return variable
}

/**
 * Adds a component to a flattened model with a variable `time` equated to the model's own time, and has `build` fill
 * it in. The model's handles are freed after.
 *
 * @param {Object} options
 * @param {Object} options.libcellml - The libcellml module (see loadLibCellML).
 * @param {string} options.cellml - The flattened model.
 * @param {string} options.componentName
 * @param {(model: Object, keep: Function) => string|null} [options.refuse] - Why the component can't be added, if
 *   it can't, asked once the model's time is found.
 * @param {(scaffold: {model: Object, component: Object, keep: Function, handles: Array, timeUnits: string}) => string[]} build
 *   - Fills in the component; gives why any of it couldn't be added.
 * @returns {{cellml: string, errors: string[]}} The model with the component, and why any of it couldn't be added.
 */
function addTimedComponent({ libcellml, cellml, componentName, refuse = () => null }, build) {
  const parser = new libcellml.Parser(false)
  const printer = new libcellml.Printer()
  const model = parser.parseModel(cellml)
  const handles = [parser, printer, model]
  /** Keeps a handle to free, and gives it back. */
  const keep = (handle) => (handles.push(handle), handle)
  try {
    const clock = findClock(model, keep)
    if (!clock) return { cellml, errors: [NO_CLOCK] }
    const refusal = refuse(model, keep)
    if (refusal) return { cellml, errors: [refusal] }
    const timeUnits = keep(clock.units()).name()

    const component = keep(new libcellml.Component())
    component.setName(componentName)
    model.addComponent(component)
    const time = keep(addVariable(libcellml, component, { name: 'time', units: timeUnits }))
    libcellml.Variable.addEquivalence(time, clock)
    const errors = build({ model, component, keep, handles, timeUnits })
    return { cellml: printer.printModel(model, false), errors }
  } finally {
    handles.reverse().forEach((handle) => handle?.delete?.())
  }
}

/**
 * Adds drivers to a flattened model. A driver's parameter is named `component/variable` as the model has it; its
 * value, and every value equivalent to it, gives way to the driver, whose number starts as that value.
 *
 * @param {Object} options
 * @param {Object} options.libcellml - The libcellml module (see loadLibCellML).
 * @param {string} options.cellml - The flattened model.
 * @param {Array<Object>} options.drivers - From planDrivers.
 * @returns {{cellml: string, errors: string[]}} The model with its drivers, and why any couldn't be added.
 */
export function addProtocolDrivers({ libcellml, cellml, drivers }) {
  return addTimedComponent({ libcellml, cellml, componentName: DRIVER_COMPONENT }, ({ model, component, keep, handles, timeUnits }) => {
    const errors = []
    /** Names a variable's units. */
    const unitsOf = (variable) => keep(variable.units()).name()
    for (const driver of drivers) {
      const { component: componentName, variable: variableName } = splitReportedName(driver.parameter)
      const targetComponent = keep(model.componentByName(componentName, true))
      const target = targetComponent && keep(targetComponent.variableByName(variableName))
      if (!target) {
        errors.push(`The protocol drives ${driver.parameter}, which isn't in the model being simulated.`)
        continue
      }
      const members = findEquivalenceSet(target, handles)
      const valued = members.filter((member) => member.initialValue() !== '')
      const startValue = valued.map((member) => member.initialValue()).find((value) => Number.isFinite(Number(value))) ?? '0'
      valued.forEach((member) => member.removeInitialValue())
      const valueUnits = unitsOf(target)
      const names = nameDriverVariables(driver)
      handles.push(
        addVariable(libcellml, component, { name: names.output, units: valueUnits }),
        addVariable(libcellml, component, { name: names.selector, units: 'dimensionless', initialValue: '0' }),
        addVariable(libcellml, component, { name: names.value, units: valueUnits, initialValue: startValue })
      )
      const output = keep(component.variableByName(names.output))
      if (target.interfaceType() !== 'public' && target.interfaceType() !== 'public_and_private') target.setInterfaceTypeByString('public')
      libcellml.Variable.addEquivalence(output, target)
      component.appendMath(writeDriverMathML(driver, { ...names, time: 'time', valueUnits, timeUnits }))
    }
    return errors
  })
}

/**
 * Adds a protocol's clock to a flattened model: experiment_time, the model's time less time_offset, a constant that
 * starts at 0.
 *
 * @param {Object} options
 * @param {Object} options.libcellml - The libcellml module (see loadLibCellML).
 * @param {string} options.cellml - The flattened model, with any drivers.
 * @returns {{cellml: string, errors: string[]}} The model with its clock, and why it couldn't be added.
 */
export function addProtocolClock({ libcellml, cellml }) {
  const refuse = (model, keep) =>
    keep(model.componentByName(CLOCK_COMPONENT, true)) ? `The model already has a ${CLOCK_COMPONENT} component.` : null
  return addTimedComponent({ libcellml, cellml, componentName: CLOCK_COMPONENT, refuse }, ({ component, keep, timeUnits }) => {
    keep(addVariable(libcellml, component, { name: 'time_offset', units: timeUnits, initialValue: '0' }))
    keep(addVariable(libcellml, component, { name: 'experiment_time', units: timeUnits }))
    component.appendMath(
      `<math xmlns="http://www.w3.org/1998/Math/MathML"><apply><eq/><ci>experiment_time</ci><apply><minus/><ci>time</ci><ci>time_offset</ci></apply></apply></math>`
    )
    return []
  })
}
