/**
 * Ontology IRIs: namespaces, canonical CURIEs and the OPB, CHEBI and GO terms the annotations use.
 */

export const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  bqbiol: 'http://biomodels.net/biology-qualifiers/',
  dcterms: 'http://purl.org/dc/terms/',
  semsim: 'http://bime.uw.edu/semsim/',
  obo: 'http://purl.obolibrary.org/obo/',
}

export const BQBIOL = {
  is: `${NS.bqbiol}is`,
  isVersionOf: `${NS.bqbiol}isVersionOf`,
  isPropertyOf: `${NS.bqbiol}isPropertyOf`,
  isPartOf: `${NS.bqbiol}isPartOf`,
}

/** The SemSim predicates of OMEX Metadata 1.2 process composites (section 2.3.7.2). */
export const SEMSIM = {
  hasSourceParticipant: `${NS.semsim}hasSourceParticipant`,
  hasSinkParticipant: `${NS.semsim}hasSinkParticipant`,
  hasMediatorParticipant: `${NS.semsim}hasMediatorParticipant`,
  hasPhysicalEntityReference: `${NS.semsim}hasPhysicalEntityReference`,
  hasMultiplier: `${NS.semsim}hasMultiplier`,
}

export const RDF_TYPE = `${NS.rdf}type`

// Canonical IRI for each CURIE prefix, the identifiers.org path form; expandCurie writes these.
export const CANONICAL_IRI = {
  CHEBI: 'https://identifiers.org/chebi/CHEBI:',
  GO: 'https://identifiers.org/go/GO:',
  SBO: 'https://identifiers.org/sbo/SBO:',
  CL: 'https://identifiers.org/cl/CL:',
  UBERON: 'https://identifiers.org/uberon/UBERON:',
  OPB: 'https://identifiers.org/opb/OPB_',
  uniprot: 'https://identifiers.org/uniprot/',
  ILX: 'http://uri.interlex.org/base/ilx_',
}

const PREFIX_CASE = Object.fromEntries(Object.keys(CANONICAL_IRI).map((prefix) => [prefix.toLowerCase(), prefix]))

const OBO_PREFIXES = ['CHEBI', 'GO', 'SBO', 'CL', 'UBERON', 'OPB']
// The prefixes with an OBO PURL; OPB has none.
const PURL_PREFIXES = OBO_PREFIXES.filter((prefix) => prefix !== 'OPB')

const IRI_PATTERNS = [
  // http://purl.obolibrary.org/obo/CHEBI_17634
  [/^https?:\/\/purl\.obolibrary\.org\/obo\/([A-Za-z]+)_(\w+)$/, (m) => [m[1], m[2]]],
  // http://identifiers.org/CHEBI:17634, /chebi/CHEBI:17634, /opb/OPB_00340, /opb:OPB_00340, /biomodels.sbo/SBO:0000290
  [
    /^https?:\/\/identifiers\.org\/(?:[\w.]+[/:])?([A-Za-z]+)[:_](\w+)$/,
    (m) => (OBO_PREFIXES.includes(m[1].toUpperCase()) ? [m[1], m[2]] : null),
  ],
  // http://identifiers.org/uniprot/P11168, identifiers.org/uniprot:P11168, purl.uniprot.org/uniprot/P11168
  [
    /^https?:\/\/(?:identifiers\.org\/uniprot[/:]|purl\.uniprot\.org\/uniprot\/|www\.uniprot\.org\/uniprot\/)(\w+)$/,
    (m) => ['uniprot', m[1]],
  ],
  // http://uri.interlex.org/base/ilx_0000001
  [/^https?:\/\/uri\.interlex\.org\/base\/ilx_(\w+)$/, (m) => ['ILX', m[1]]],
]

/**
 * Returns the canonical CURIE for an ontology IRI or CURIE, e.g. 'CHEBI:17634' or 'uniprot:P11168'.
 *
 * @param {string} iriOrCurie - Any supported IRI form, or a CURIE in any prefix case.
 * @returns {string} The CURIE, or the input unchanged when it is not a known ontology term.
 */
export function canonicalCurie(iriOrCurie) {
  if (typeof iriOrCurie !== 'string') return iriOrCurie
  for (const [pattern, toParts] of IRI_PATTERNS) {
    const match = iriOrCurie.match(pattern)
    const parts = match && toParts(match)
    if (parts) return formatCurie(parts[0], parts[1])
  }
  const curie = iriOrCurie.match(/^([A-Za-z]+)[:_](\w+)$/)
  if (curie && PREFIX_CASE[curie[1].toLowerCase()]) return formatCurie(curie[1], curie[2])
  return iriOrCurie
}

function formatCurie(prefix, id) {
  const canonicalPrefix = PREFIX_CASE[prefix.toLowerCase()] ?? prefix
  return `${canonicalPrefix}:${id}`
}

/**
 * Returns the canonical IRI for a CURIE.
 *
 * @param {string} curie - e.g. 'GO:0005737'.
 * @returns {string} The IRI, or the input unchanged when its prefix is unknown.
 */
export function expandCurie(curie) {
  const [prefix, id] = splitCurie(curie)
  return prefix && CANONICAL_IRI[prefix] ? `${CANONICAL_IRI[prefix]}${id}` : curie
}

/**
 * Returns the OBO PURL of a CURIE, the IRI OLS knows a term by.
 *
 * @param {string} curie - e.g. 'GO:0005737'.
 * @returns {string} The PURL, or the canonical IRI for a prefix outside OBO.
 */
export function oboIri(curie) {
  const [prefix, id] = splitCurie(curie)
  return PURL_PREFIXES.includes(prefix) ? `${NS.obo}${prefix}_${id}` : expandCurie(curie)
}

/**
 * Splits a canonical CURIE into prefix and local id.
 *
 * @param {string} curie
 * @returns {[string|null, string]} The prefix, or null when the value is not a known CURIE.
 */
export function splitCurie(curie) {
  const index = typeof curie === 'string' ? curie.indexOf(':') : -1
  const prefix = index > 0 ? curie.slice(0, index) : null
  if (!prefix || !CANONICAL_IRI[prefix]) return [null, curie]
  return [prefix, curie.slice(index + 1)]
}

/**
 * Whether a value is a canonical CURIE with the given prefix.
 *
 * @param {string} curie
 * @param {string} prefix - e.g. 'CHEBI'.
 * @returns {boolean}
 */
export function hasPrefix(curie, prefix) {
  return splitCurie(curie)[0] === prefix
}

/**
 * Splits a subject IRI into its file name and fragment.
 *
 * @param {string} iri
 * @returns {{ file: string, fragment: string }|null}
 */
export function splitSubject(iri) {
  const hash = iri.indexOf('#')
  if (hash < 0) return null
  const path = iri.slice(0, hash)
  return {
    file: decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)),
    fragment: decodeURIComponent(iri.slice(hash + 1)),
  }
}

// OPB is not in OLS. These ids match the OPB term lists SemGen caches in its cfg files, a provisional check
// until they are confirmed against an OPB release. A species' flow is OPB's "chemical amount flow rate", whether
// its units are per membrane area or not.
export const OPB = {
  concentration: 'OPB:00340',
  amount: 'OPB:00425',
  molarFlowRate: 'OPB:00592',
  // OPB's "chemical amount density flow rate": a concentration's rate of change, such as mM/s, offered as a
  // concentration flow rate.
  amountDensityFlowRate: 'OPB:00593',
  fluidVolume: 'OPB:00154',
  spatialArea: 'OPB:00295',
  chemicalPotential: 'OPB:00378',
  electricalPotential: 'OPB:00506',
  chargeFlowRate: 'OPB:00318',
}

// Flows of a species: a molar flow rate (an amount per time, or per area and time), or a concentration flow rate.
export const MOLAR_FLOW_PROPERTIES = new Set([OPB.molarFlowRate, OPB.amountDensityFlowRate])

/**
 * Whether an OPB property is a molar flow of a species, per area or not.
 *
 * @param {string|null} property - A canonical OPB CURIE.
 * @returns {boolean}
 */
export function isMolarFlow(property) {
  return MOLAR_FLOW_PROPERTIES.has(property)
}

export const FLOW_PROPERTIES = new Set([...MOLAR_FLOW_PROPERTIES, OPB.chargeFlowRate])

/**
 * Whether an OPB property is a flow (a rate into the located entity).
 *
 * @param {string} property - A canonical OPB CURIE.
 * @returns {boolean}
 */
export function isFlowProperty(property) {
  return FLOW_PROPERTIES.has(property)
}

// Properties of a species, which mean nothing without one.
export const SPECIES_PROPERTIES = new Set([
  OPB.concentration,
  OPB.amount,
  OPB.chemicalPotential,
  ...MOLAR_FLOW_PROPERTIES,
])

/**
 * Whether an OPB property is of a species, so an annotation of it names one.
 *
 * @param {string|null} property - A canonical OPB CURIE.
 * @returns {boolean}
 */
export function takesSpecies(property) {
  return SPECIES_PROPERTIES.has(property)
}

/**
 * Whether an annotation of an OPB property may name a species: a property of one, or a charge flow, which may say
 * which ion carries it (as SemSim does) or, for a net current of several ions, none.
 *
 * @param {string|null} property - A canonical OPB CURIE.
 * @returns {boolean}
 */
export function allowsSpecies(property) {
  return takesSpecies(property) || property === OPB.chargeFlowRate
}

export const CHEBI = {
  sodium: 'CHEBI:29101',
  potassium: 'CHEBI:29103',
  glucose: 'CHEBI:17634',
  proton: 'CHEBI:15378',
  atp: 'CHEBI:15422',
  adp: 'CHEBI:16761',
  phosphate: 'CHEBI:24838',
  hydrogenphosphate: 'CHEBI:43474',
}

/** How a location names a place that is part of the instance itself: 'self+' and the place's GO term. */
const OWN_PLACE_PREFIX = 'self+'

/**
 * The GO term of a place that is part of the instance itself.
 *
 * @param {string|null|undefined} location - A sidecar location.
 * @returns {string|null} The term after 'self+'; null for any other location.
 */
export const ownPlaceTerm = (location) =>
  location?.startsWith(OWN_PLACE_PREFIX) ? location.slice(OWN_PLACE_PREFIX.length) : null

/**
 * The location of a place that is part of the instance itself.
 *
 * @param {string} term - The place's GO term.
 * @returns {string} 'self+' and the term.
 */
export const ownPlaceLocation = (term) => `${OWN_PLACE_PREFIX}${term}`

/**
 * Whether a location is the instance itself, 'self', or a place of its own, 'self+GO:…'.
 *
 * @param {string|null|undefined} location - A sidecar location.
 * @returns {boolean}
 */
export const isSelfLocation = (location) => location === 'self' || ownPlaceTerm(location) !== null

/**
 * A tube's two ends as locations: the place its own process takes from, and the place it delivers to. A side-car
 * names neither by a term: they are its untyped local places, told apart by the direction of a process between them
 * (see readSidecar). Placement gives the tube's first end 'upstream' and its second 'downstream'.
 */
export const TUBE_END = Object.freeze({ upstream: 'end:upstream', downstream: 'end:downstream' })

/**
 * Whether a location is one of a tube's ends.
 *
 * @param {string|null|undefined} location - A sidecar location.
 * @returns {boolean}
 */
export const isTubeEnd = (location) => location === TUBE_END.upstream || location === TUBE_END.downstream

/**
 * The compartment a process module is in, as a location: whichever compartment holds the zone it is placed in, a
 * cell's inside or a region outside every membrane. A side-car names it as a local place that is a physical
 * compartment (SBO:0000290) and not the module itself.
 */
export const CONTAINER = 'container'

/**
 * A CURIE as the name of a local node, its letters and digits kept and the rest made '_', e.g. 'CHEBI_29101'.
 *
 * @param {string} curie
 * @returns {string}
 */
export const curieAsName = (curie) => curie.replace(/[^A-Za-z0-9]/g, '_')

export const GO = {
  cytoplasm: 'GO:0005737',
  extracellularRegion: 'GO:0005576',
  plasmaMembrane: 'GO:0005886',
  glucoseSodiumSymporter: 'GO:0005412',
  glucoseTransporter: 'GO:0055056',
  sodiumPotassiumAtpase: 'GO:0005391',
  inwardRectifierPotassiumChannel: 'GO:0005242',
  glycolysis: 'GO:0006096',
}

/** GO cellular components that locate a quantity relative to an instance. */
export const GO_LOCATIONS = new Set([GO.cytoplasm, GO.extracellularRegion, GO.plasmaMembrane])

/**
 * Whether a CURIE can name a place: one of the three every cell has, or any other GO term. Which GO terms are
 * cellular components is not kept here; an imported side-car's are checked against the ontology service (see
 * findMisplacedTerms).
 *
 * @param {string|null|undefined} curie - Canonical.
 * @returns {boolean}
 */
export const isGoPlace = (curie) => typeof curie === 'string' && (GO_LOCATIONS.has(curie) || /^GO:\d{7}$/.test(curie))

export const SBO = {
  physicalCompartment: 'SBO:0000290',
  transportReaction: 'SBO:0000185',
  // A process module's kinds: any process, and the ones offered by name.
  process: 'SBO:0000375',
  biochemicalReaction: 'SBO:0000176',
  nonCovalentBinding: 'SBO:0000177',
  degradation: 'SBO:0000179',
}

/**
 * Whether a CURIE names what a process module is: an SBO term other than a physical compartment or a transport
 * reaction, which name a compartment and a transporter. A process module is no protein and in no membrane, such as a
 * reaction, a binding or a degradation within a compartment.
 *
 * @param {string|null|undefined} curie - Canonical.
 * @returns {boolean}
 */
export const isProcessKindTerm = (curie) =>
  typeof curie === 'string' &&
  /^SBO:\d{7}$/.test(curie) &&
  curie !== SBO.physicalCompartment &&
  curie !== SBO.transportReaction

/**
 * Whether a CURIE can name the transport process a module is when it is no one protein: SBO's transport reaction, or
 * a GO term other than the cell's three places, such as GO:0022840 (leak channel activity). Which GO terms are
 * molecular functions is not kept here.
 *
 * @param {string|null|undefined} curie - Canonical.
 * @returns {boolean}
 */
export const isProcessTerm = (curie) =>
  curie === SBO.transportReaction || (typeof curie === 'string' && /^GO:\d{7}$/.test(curie) && !GO_LOCATIONS.has(curie))
