import { MarkerType } from '@vue-flow/core'

export const DEFAULT_PROJECT_NAME = 'phlynx-project'
export const PHLYNX_PROJECT_IDENTIFIER = 'phlynx-project'
export const PHLYNX_PROJECT_VERSION = '1.4.0'

export const SOURCE_HANDLE_TYPE = 'source'
export const TARGET_HANDLE_TYPE = 'target'
export const HANDLE_VARIANT = {
  DEFAULT: 'default', 
  GHOST: 'ghost',      
}
export const NUM_GHOST_HANDLES_LEFT_RIGHT = 5
export const NUM_GHOST_HANDLES_TOP_BOT = 7
export const HANDLE_SPACING = 25

/** How wide a resizable panel's drag handle is, in pixels, beside the width the panel reports. */
export const PANEL_RESIZE_HANDLE_WIDTH = 6

// Groupings new modules go in, by format: a label in each math reference, not a file (see services/userModules).
export const USER_MODULES_FILE = 'User_Modules.cellml'
export const CELLDL_USER_MODULES_FILE = 'User_Modules.celldl'
export const DEFAULT_CELLML_FILE_NAME = 'model.cellml'

// How long the math editors wait after typing stops before reporting the edit.
export const MATH_EDIT_DEBOUNCE_MS = 500
export const RESCALE_ASPECT_RATIO = 3
export const RESCALE_TARGET_SPACING = 1000

export const markerEnd = MarkerType.ArrowClosed
export const edgeLineOptions = {
  type: 'smoothstep',
  markerEnd: markerEnd,
  style: {
    strokeWidth: 5,
  },
}

/** Stroke widths of a connection, by its `width` appearance. */
export const EDGE_WIDTHS = Object.freeze({ thin: 2.5, normal: 5, thick: 8 })
/** Arrowhead sizes of a connection in flow units, by its `arrow` appearance; medium is the original size. */
export const ARROW_SIZES = Object.freeze({ small: 45, medium: 62.5, large: 85 })
/** A connection's corners: smoothstep rounds them, step keeps them square. */
export const EDGE_PATHS = Object.freeze(['smoothstep', 'step'])
/** A connection's appearance where its `edge.data.appearance` has no value. */
export const BUILT_IN_EDGE_APPEARANCE = Object.freeze({ path: 'smoothstep', arrow: 'medium', width: 'normal' })

export const FLOW_IDS = {
  MAIN: 'main-flow-editor',
  MACRO: 'macro-builder-editor',
  EDGE: 'edge-conn-flow',
  BIO: 'bio-flow-editor',
}

/** The faded dot grid behind the diagram and physiological views. */
export const BACKGROUND_DOTS = { size: 2, gap: 20, patternColor: '#BDBDBD' }

export const PARAMETER_TYPE_OPTIONS = [
  { value: 'constant', label: 'constant' },
  { value: 'global_constant', label: 'global' },
  { value: 'variable', label: 'variable' },
  { value: 'boundary_condition', label: 'boundary' },
]


export const PHLYNX_GLOBAL_PARAMETERS_COMPONENT_NAME = 'global_parameters'
export const PHLYNX_INSTANCE_PARAMETERS_COMPONENT_NAME = 'instance_parameters'
// The component an export adds to hold the variable of integration.
export const PHLYNX_ENVIRONMENT_COMPONENT_NAME = 'phlynx_environment'
// The components an export adds, by name and id. A name gets a suffix when a module already uses it, so the id is
// what identifies the component.
export const PHLYNX_GENERATED_COMPONENTS = Object.freeze({
  environment: { name: PHLYNX_ENVIRONMENT_COMPONENT_NAME, id: 'phlynx_autogen_environment_0001' },
  globalParameters: { name: PHLYNX_GLOBAL_PARAMETERS_COMPONENT_NAME, id: 'phlynx_autogen_global_parameters_0001' },
  instanceParameters: { name: PHLYNX_INSTANCE_PARAMETERS_COMPONENT_NAME, id: 'phlynx_autogen_instance_parameters_0001' },
  summations: { name: 'generated_summations', id: 'phlynx_autogen_summations_0001' },
  multiplications: { name: 'generated_multiplications', id: 'phlynx_autogen_multiplications_0001' },
  inspectionModules: { name: 'inspection_modules', id: 'phlynx_autogen_inspection_modules_0001' },
  affineUnitConversions: { name: 'affine_unit_conversions', id: 'phlynx_autogen_affine_unit_conversions_0001' },
})
export const PHLYNX_ENVIRONMENT_COMPONENT_ID = PHLYNX_GENERATED_COMPONENTS.environment.id
export const PHLYNX_GENERATED_COMPONENT_IDS = new Set(Object.values(PHLYNX_GENERATED_COMPONENTS).map(({ id }) => id))

export const INSTANCE_PARAMETER_COMPONENT_NAMES = new Set(['model_parameters', PHLYNX_INSTANCE_PARAMETERS_COMPONENT_NAME])
export const GLOBAL_PARAMETER_COMPONENT_NAMES = new Set([PHLYNX_GLOBAL_PARAMETERS_COMPONENT_NAME])
export const PARAMETER_COMPONENT_NAMES = new Set([
  ...INSTANCE_PARAMETER_COMPONENT_NAMES,
  ...GLOBAL_PARAMETER_COMPONENT_NAMES,
])

export const AFFINE_UNIT_CONVERSIONS = {
  celsius:    { baseUnit: 'kelvin',  scale: 1,        offset: 273.15  },
  fahrenheit: { baseUnit: 'kelvin',  scale: 5 / 9,    offset: 255.372 },
}

// Parameter tables mount only visible rows past this size; mounting a few hundred rows blocked the page.
export const TABLE_VIRTUAL_SCROLL_MIN_ROWS = 40
export const TABLE_ROW_HEIGHT_PX = 43

// Edge connection dialog parameters
export const ROW_H    = 52          // px per port row
export const NODE_W   = 540         // px per column
export const PAD      = 10          // top/bottom canvas padding
export const AUTOSCROLL_ZONE = 60   // px from canvas edge that triggers autoscroll
export const AUTOSCROLL_SPEED = 10  // max px per frame
// The same while dragging a new connection across the canvas.
export const CONNECT_AUTOSCROLL_ZONE = 60
export const CONNECT_AUTOSCROLL_SPEED = 12

/**
 * The port types a coupling's target may have, by its source's port type. An entrance port is never a source, so it
 * has no entry: the source types are this table's keys.
 */
// An edge couples its source's exit or general ports to its target's entrance or general ports, as physiome_schemas
// defines them (entrance ports take the instances in the inp list, exit ports those in the out list, general ports
// either) and circulatory_autogen connects them.
export const TARGET_COMPATIBLE = {
  exit_ports: new Set(['entrance_ports', 'general_ports']),
  general_ports: new Set(['entrance_ports', 'general_ports']),
}
export const CELLML_NS = 'http://www.cellml.org/cellml/2.0#'
export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
export const XLINK_NS = 'http://www.w3.org/1999/xlink'
/** SED-ML Level 1 Version 4, which PhLynx writes. */
export const SEDML_NS = 'http://sed-ml.org/sed-ml/level1/version4'
/** SED-ML Level 1 Version 3, which PhLynx also reads. */
export const SEDML_L1V3_NS = 'http://sed-ml.org/sed-ml/level1/version3'
export const OMEX_MANIFEST_NS = 'http://identifiers.org/combine.specifications/omex-manifest'
/** JSZip options for the smallest archive, which every downloaded archive uses. */
export const ZIP_SMALLEST = Object.freeze({ compression: 'DEFLATE', compressionOptions: Object.freeze({ level: 9 }) })
/** The COMBINE archive format of each kind of file an OMEX manifest lists. */
export const COMBINE_FORMATS = Object.freeze({
  omex: 'http://identifiers.org/combine.specifications/omex',
  cellml: 'http://identifiers.org/combine.specifications/cellml',
  sedml: 'http://identifiers.org/combine.specifications/sed-ml',
})

/** The reserved units file that holds units made from typed expressions, e.g. `mV/ms`. */
export const GENERATED_UNITS_FILE = 'generated_units.cellml'

export const STANDARD_UNITS = [
    'ampere',
    'becquerel',
    'candela',
    'coulomb',
    'dimensionless',
    'farad',
    'gram',
    'gray',
    'henry',
    'hertz',
    'joule',
    'katal',
    'kelvin',
    'kilogram',
    'litre',
    'lumen',
    'lux',
    'metre',
    'mole',
    'newton',
    'ohm',
    'pascal',
    'radian',
    'second',
    'siemens',
    'sievert',
    'steradian',
    'tesla',
    'volt',
    'watt',
    'weber',
]

export const TIME_UNITS = new Set(['second', 'millisecond', 'microsecond', 'minute', 'hour', 'ms', 's'])
export const TIME_NAMES = new Set(['time', 't'])

export const ACCESS = 'access'
export const NO_ACCESS = 'no_access'

/** The config type of a parameter shared by every module. */
export const GLOBAL_CONSTANT_TYPE = 'global_constant'
export const VALUE_REQUIRED_TYPES = new Set(['constant', GLOBAL_CONSTANT_TYPE])

export const MAX_VISIBLE_TAGS = 1

export const MAIN_NODE_TYPE = 'instanceNode'
export const GHOST_NODE_TYPE = 'ghostNode'
export const GHOST_MODULE_FILENAME = 'ghost_modules.cellml'
export const GHOST_MATH_REF = `${GHOST_MODULE_FILENAME}:ghost`
export const GHOST_MODULE_REF = 'ghost:ghost'
export const NEW_MODULE_FILENAME = 'template_modules.cellml'
export const NEW_MODULE_MATH_REF = `${NEW_MODULE_FILENAME}:new_module`
export const NEW_MODULE_REF = 'new_module:phlynx'
export const PROTECTED_MATH_REFS = new Set([NEW_MODULE_MATH_REF, GHOST_MATH_REF])

export const GHOST_MODULE_DEFINITION = {
  moduleRef: GHOST_MODULE_REF,
  mathRef: GHOST_MATH_REF,
  ports: [],
  variables: [],
}

export const MACRO_BUILDER_ARROW = 'macro-builder-arrow'

export const PORT_TYPE_OPTIONS = [
  { value: 'general_ports',  label: 'G' },
  { value: 'entrance_ports', label: 'I' },
  { value: 'exit_ports',     label: 'O' },  
]

/*--- Folder and File Handling ---*/
export const IMPORT_KEYS = {
  INSTANCE_ARRAY: 'instanceArray',
  MODULE_CONFIG: 'moduleConfig',
  CELLML_FILE: 'cellMLFile',
  CELLDL_FILE: 'cellDLFile',
  PARAMETER: 'parameter',
  TURTLE: 'turtle',
  OMEX: 'omex',
}

export const SEND_KEYS = {
  OPENCOR: 'OpenCOR',
  OPENCOR_SELECTION: 'OpenCORSelection',
  CUFLYNX: 'CUFLynx',
}

export const IMPORT_LABELS = {
  INSTANCE_ARRAY: 'Instance Array (.json, .csv)',
  MODULE_CONFIG: 'Module Configurations (.json)',
  CELLML_FILE: 'CellML File (.cellml or .xml)',
  CELLDL_FILE: 'CellDL Diagram (.celldl)',
  PARAMETER: 'Parameters (.json, .csv)',
  TURTLE: 'Module Annotations (.ttl)',
  OMEX: 'COMBINE Archive (OMEX)',
}

export const EXPORT_KEYS = {
  CA: 'circulatoryAutogen',
  CELLML: 'cellml',
  OMEX: 'omex',
  CUFLYNX: 'cufLynx',
  CELLML_SELECTION: 'cellmlSelection',
  OMEX_SELECTION: 'omexSelection',
}

export const TTL_FILE_TYPES = [
  {
    description: 'Turtle RDF File',
    accept: { 'application/ttl': ['.ttl'] },
  },
]

export const CELLML_FILE_TYPES = [
  {
    description: 'CellML File',
    accept: { 'application/xml': ['.cellml', '.xml'] },
  },
]

export const JSON_FILE_TYPES = [
  {
    description: 'JSON File',
    accept: { 'application/json': ['.json'] },
  },
]

export const ZIP_FILE_TYPES = [
  {
    description: 'ZIP File',
    accept: { 'application/zip': ['.zip'] },
  },
]

export const OMEX_FILE_TYPES = [
  {
    description: 'COMBINE Archive (OMEX)',
    accept: { 'application/zip': ['.omex'] },
  },
]

export const RELEVANT_EXTENSIONS = new Set(['.csv', '.json', '.omex', '.cellml', '.xml', '.celldl'])
export const DB_NAME = 'phlynx-import'
export const STORE_NAME = 'handles'
export const HANDLE_KEY = 'importFolderHandle'

/*--- Instance Handles ---*/
export const HANDLE_SIDES = ["left", "right", "top", "bottom"]
export const SOURCE_HANDLE_PRIORITY = ["right", "bottom", "top", "left"]
export const TARGET_HANDLE_PRIORITY = ["left", "top", "bottom", "right"]

export const BASELINE_SIMULATION_SETTINGS = {
  pointInterval: 0.001,
  startingPoint: 0.0,
  endingPoint: 10.0,
  initialPoint: 0.0,
  solver: 'CVODE',
  // The solver settings, as sedParameters.js's DEFAULT_SOLVER_SETTINGS.
  timeStep: 0.0,
  relativeTolerance: 1e-7,
  absoluteTolerance: 1e-7,
  maxSteps: 500,
}
