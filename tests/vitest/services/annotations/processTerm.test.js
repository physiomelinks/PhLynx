import { describe, expect, it } from 'vitest'

import { createAnnotationDraft, getDraftKind, setDraftKind } from '../../../../src/services/annotations/draft.js'
import { CHEBI, GO, OPB, SBO, isProcessTerm } from '../../../../src/services/annotations/iris.js'
import { componentKind, parseSidecar } from '../../../../src/services/annotations/sidecar.js'
import { editSidecar } from '../../../../src/services/annotations/sidecarEdit.js'
import { readSidecarComponent } from '../../../../src/services/annotations/sidecarFiles.js'
import { resolveBioRole } from '../../../../src/services/bioView/roles.js'
import { speciesNetwork } from '../../../../src/services/bioView/species.js'
import { IMPORT_KEYS } from '../../../../src/utils/constants.js'
import { getImportConfig } from '../../../../src/utils/import.js'
import { buildNotAddedWarning } from '../../../../src/utils/importBatch.js'

// A Na⁺ leak current: no one protein, so its component is a transport process. j_leak is its flow into the
// cytoplasm, j_leak_o into the extracellular region.
const leak = (term = 'go:0022840') => `@prefix bqbiol: <http://biomodels.net/biology-qualifiers/> .
@prefix semsim: <http://bime.uw.edu/semsim/> .
@prefix opb: <https://identifiers.org/opb/OPB_> .
@prefix chebi: <https://identifiers.org/chebi/CHEBI:> .
@prefix go: <https://identifiers.org/go/GO:> .
@prefix sbo: <https://identifiers.org/sbo/SBO:> .
@prefix m: <./leak.cellml#> .
@prefix local: <./leak.ttl#> .

m:leak bqbiol:is ${term} .
local:entity_self bqbiol:is ${term} ;
    bqbiol:isPartOf go:0005886 .
local:Na_in bqbiol:is chebi:29101 ;
    bqbiol:isPartOf go:0005737 .
local:Na_out bqbiol:is chebi:29101 ;
    bqbiol:isPartOf go:0005576 .
m:j_leak bqbiol:isVersionOf opb:00592 ;
    bqbiol:isPropertyOf local:process_j_leak .
local:process_j_leak semsim:hasSourceParticipant [ semsim:hasPhysicalEntityReference local:Na_out ] ;
    semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference local:Na_in ] .
m:j_leak_o bqbiol:isVersionOf opb:00592 ;
    bqbiol:isPropertyOf local:process_j_leak_o .
local:process_j_leak_o semsim:hasSourceParticipant [ semsim:hasPhysicalEntityReference local:Na_in ] ;
    semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference local:Na_out ] .
`
const CELLML = `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://www.cellml.org/cellml/2.0#" name="Leak">
  <component name="leak">
    <variable id="j_leak" name="j_leak" units="mol_per_s" interface="public"/>
    <variable id="j_leak_o" name="j_leak_o" units="mol_per_s" interface="public"/>
  </component>
</model>
`
const MATH_REF = 'leak.cellml:leak'

describe('a sidecar whose component is a transport process', () => {
  it('takes SBO:0000185 or a GO activity as a process term, never one of the cell’s places', () => {
    expect(isProcessTerm(SBO.transportReaction)).toBe(true)
    expect(isProcessTerm('GO:0022840')).toBe(true)
    for (const curie of [GO.cytoplasm, GO.extracellularRegion, GO.plasmaMembrane, SBO.physicalCompartment, 'uniprot:P11168']) {
      expect(isProcessTerm(curie)).toBe(false)
    }
    expect(componentKind(['GO:0022840'])).toBe('transporter')
    // A protein, membrane or compartment term still says what the module is.
    expect(componentKind(['uniprot:P11168', 'GO:0022840'])).toBe('transporter')
    expect(componentKind([GO.plasmaMembrane])).toBe('membrane')
  })

  it('is read as the component, so the annotations import keeps the file', async () => {
    for (const term of ['go:0022840', 'sbo:0000185']) {
      expect(await readSidecarComponent(leak(term))).toMatchObject({ mathRef: MATH_REF, kind: 'transporter' })
    }
    const [field] = getImportConfig(IMPORT_KEYS.TURTLE).fields
    const file = new File([leak()], 'leak.ttl')
    await expect(field.parser(file)).resolves.toMatchObject({ mathRef: MATH_REF })
    // A component with no kind term is still refused, naming the terms that would do.
    await expect(field.parser(new File([leak('go:0005737')], 'cytoplasm.ttl'))).rejects.toThrow('SBO:0000185')
  })

  it('parses without warnings, as a membrane protein whose flows run into the cytoplasm and outside', async () => {
    const sidecar = await parseSidecar(leak(), { mathRef: MATH_REF, cellml: CELLML })
    expect(sidecar.warnings).toEqual([])
    expect(sidecar.component.kind).toBe('transporter')
    expect(resolveBioRole({ name: 'leak' }, { sidecar }).role).toBe('membraneProtein')
  })

  it('carries a species path through it from outside the cell to inside', async () => {
    const sidecar = await parseSidecar(leak(), { mathRef: MATH_REF, cellml: CELLML })
    // A pool holding Na⁺, with its net inflow.
    const own = (variable, property) => ({ variable, subject: `m#${variable}`, property, species: [CHEBI.sodium], location: 'self' })
    const pool = { variables: [own('c_Na', OPB.concentration), own('v_Na', OPB.molarFlowRate)] }
    const node = (id, mathRef) => ({ id, data: { name: id, mathRef } })
    const port = (variable) => ({ portType: 'general_ports', label: variable, variables: [variable] })
    const edge = (source, target, a, b) => ({
      id: `${source}-${target}`,
      source,
      target,
      data: { couplings: [{ sourcePort: port(a), targetPort: port(b) }] },
    })
    const nodes = [node('bath', 'pool'), node('cell', 'pool'), node('leak', MATH_REF)]
    const sidecars = { pool, [MATH_REF]: sidecar }
    const roles = { bath: 'region', cell: 'cytosol', leak: resolveBioRole(nodes[2].data, { sidecar }).role }
    const network = speciesNetwork({
      nodes,
      edges: [edge('bath', 'leak', 'v_Na', 'j_leak_o'), edge('leak', 'cell', 'j_leak', 'v_Na')],
      roleOf: (id) => roles[id],
      sidecarOf: (n) => sidecars[n.data.mathRef] ?? null,
    })
    expect(network.paths).toEqual([
      { protein: 'leak', species: CHEBI.sodium, label: 'Na⁺', outside: 'bath', inside: 'cell' },
    ])
  })

  it('is set in the editor as a transporter’s term, in the plasma membrane', async () => {
    const pool = leak('sbo:0000290').replace('    bqbiol:isPartOf go:0005886 .', '    .')
    const set = await editSidecar(pool, MATH_REF, { componentKind: 'transporter', transporter: SBO.transportReaction })
    const read = await parseSidecar(set, { mathRef: MATH_REF, cellml: CELLML })
    expect(read.component).toMatchObject({ kind: 'transporter', is: [SBO.transportReaction] })
    expect(read.warnings).toEqual([])
    expect(set).toMatch(/local:entity_self[^.]*bqbiol:isPartOf go:0005886/)

    const named = await editSidecar(set, MATH_REF, { componentKind: 'transporter', transporter: 'GO:0022840' })
    expect((await parseSidecar(named, { mathRef: MATH_REF })).component.is).toEqual(['GO:0022840'])
    // Without a term, a transporter keeps the one it has.
    const kept = await editSidecar(named, MATH_REF, { componentKind: 'transporter' })
    expect((await parseSidecar(kept, { mathRef: MATH_REF })).component.is).toEqual(['GO:0022840'])
  })

  it('gives the draft its process term, as a transporter’s accession, after a protein', async () => {
    const sidecar = await parseSidecar(leak(), { mathRef: MATH_REF, cellml: CELLML })
    expect(getDraftKind(createAnnotationDraft(), sidecar)).toEqual({ componentKind: 'transporter', transporter: 'GO:0022840' })
    const draft = setDraftKind(createAnnotationDraft(), sidecar, 'transporter', SBO.transportReaction)
    expect(getDraftKind(draft, sidecar)).toEqual({ componentKind: 'transporter', transporter: SBO.transportReaction })
    // Choosing the term it already has leaves nothing to save.
    expect(setDraftKind(draft, sidecar, 'transporter', 'GO:0022840').componentKind).toBeUndefined()
    // A protein names it before a process term.
    const both = { component: { kind: 'transporter', is: ['GO:0022840', 'uniprot:P11168'] } }
    expect(getDraftKind(createAnnotationDraft(), both).transporter).toBe('uniprot:P11168')
  })
})

describe('buildNotAddedWarning', () => {
  it('names every file the dialog could not add, with why, or nothing', () => {
    expect(buildNotAddedWarning(new Map())).toBeNull()
    const warning = buildNotAddedWarning(
      new Map([
        ['a.ttl', 'No single annotated component'],
        ['b.ttl', 'No single annotated component'],
        ['c.ttl', 'Invalid Turtle: x'],
      ])
    )
    expect(warning).toMatchObject({ type: 'warning', title: 'Files Not Imported' })
    expect(warning.message).toContain('a.ttl')
    expect(warning.message).toContain('b.ttl')
    expect(warning.message).toContain('c.ttl — Invalid Turtle: x')
  })
})
