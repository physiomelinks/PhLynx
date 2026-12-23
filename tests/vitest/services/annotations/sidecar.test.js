import { describe, expect, it } from 'vitest'
import {
  SIDECAR_BASE_IRI,
  componentKind,
  parseSidecar,
  parseSidecars,
} from '../../../../src/services/annotations/sidecar.js'
import { isMolarFlow, splitSubject } from '../../../../src/services/annotations/iris.js'
import { readToy } from '../../helpers/toy/toyModel.js'

const byVariable = (sidecar) => Object.fromEntries(sidecar.variables.map((entry) => [entry.variable, entry]))

const PREFIXES = `@prefix bqbiol: <http://biomodels.net/biology-qualifiers/> .
@prefix semsim: <http://bime.uw.edu/semsim/> .
@prefix opb: <https://identifiers.org/opb/OPB_> .
@prefix chebi: <https://identifiers.org/chebi/CHEBI:> .
@prefix go: <https://identifiers.org/go/GO:> .
@prefix sbo: <https://identifiers.org/sbo/SBO:> .
@prefix uniprot: <https://identifiers.org/uniprot/> .
@prefix m: <./pool.cellml#> .
@prefix local: <./pool.ttl#> .
`
const POOL_HEAD = `${PREFIXES}m:pool bqbiol:is sbo:0000290 .
local:entity_self bqbiol:is sbo:0000290 .
`
/** Parses Turtle against the toy pool math. */
const parsePool = (text, cellml = readToy('pool.cellml')) => parseSidecar(text, { mathRef: 'pool.cellml:pool', cellml })


describe('parseSidecar', () => {
  it('reads a compartment: self-located properties', async () => {
    const sidecar = await parseSidecar(readToy('pool.ttl'), { mathRef: 'pool.cellml:pool', cellml: readToy('pool.cellml') })
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(sidecar).toMatchObject({ mathRef: 'pool.cellml:pool', file: 'pool.cellml', componentName: 'pool' })
    expect(sidecar.component).toMatchObject({ kind: 'compartment', is: ['SBO:0000290'], isVersionOf: [] })
    const variables = byVariable(sidecar)
    expect(Object.keys(variables).sort()).toEqual(['area', 'c_A', 'v_A', 'volume'])
    expect(variables.c_A).toMatchObject({ property: 'OPB:00340', species: ['CHEBI:29101'], location: 'self' })
    expect(variables.c_A.entity).toEqual({ self: false, is: ['CHEBI:29101'], isPartOf: 'self' })
    const v_A = { property: 'OPB:00592', species: ['CHEBI:29101'], location: 'self', from: null }
    expect(variables.v_A).toMatchObject(v_A)
    expect(variables.v_A.process).toMatchObject({ sources: [], mediators: [], sinks: [{ location: 'self', multiplier: 1 }] })
    expect(variables.c_A.process).toBeNull()
    expect(variables.volume).toMatchObject({ property: 'OPB:00154', species: [], location: 'self' })
    expect(variables.volume.entity.self).toBe(true)
    expect(variables.area).toMatchObject({ property: 'OPB:00295', species: [], location: 'self+GO:0005886' })
  })

  it('reads the module’s own entity in the namespace of a file named otherwise, as a module library names them', async () => {
    const text = readToy('pool.ttl').replace('@prefix local: <./pool.ttl#>', '@prefix local: <./pool_v02_annotations.ttl#>')
    const sidecar = await parsePool(text)
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    const variables = byVariable(sidecar)
    expect(variables.c_A).toMatchObject({ property: 'OPB:00340', species: ['CHEBI:29101'], location: 'self' })
    expect(variables.volume.entity.self).toBe(true)
    expect(variables.area).toMatchObject({ location: 'self+GO:0005886' })
  })

  it('reads a membrane', async () => {
    const sidecar = await parseSidecar(readToy('wall.ttl'), { mathRef: 'wall.cellml:wall', cellml: readToy('wall.cellml') })
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(sidecar.component.kind).toBe('membrane')
    const variables = byVariable(sidecar)
    expect(variables.u).toMatchObject({ property: 'OPB:00506', location: 'self' })
    expect(variables.i_tot).toMatchObject({ property: 'OPB:00318', species: [], location: 'self', from: null })
    expect(variables.i_tot.process.sinks[0].entity).toBe(`${SIDECAR_BASE_IRI}wall.ttl#entity_self`)
  })

  it('reads a transporter written with alternative IRI forms and a CellML id subject', async () => {
    const sidecar = await parseSidecar(readToy('porter.ttl'), {
      mathRef: 'porter.cellml:porter',
      cellml: readToy('porter.cellml'),
    })
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(sidecar.component).toMatchObject({
      kind: 'transporter',
      is: ['uniprot:Q0TOY1'],
      isVersionOf: ['GO:0005412'],
    })
    const variables = byVariable(sidecar)
    expect(Object.keys(variables).sort()).toEqual(['area', 'c_A_i', 'c_A_o', 'j_A', 'u', 'v_A_i', 'v_A_o'])
    expect(variables.c_A_i).toMatchObject({ property: 'OPB:00340', species: ['CHEBI:29101'], location: 'GO:0005737' })
    expect(variables.c_A_o).toMatchObject({ property: 'OPB:00340', species: ['CHEBI:29101'], location: 'GO:0005576' })
    expect(variables.v_A_i).toMatchObject({
      subject: 'https://phlynx.invalid/modules/porter.cellml#flux_in',
      property: 'OPB:00592',
      species: ['CHEBI:29101'],
      location: 'GO:0005737',
    })
    expect(variables.v_A_i).toMatchObject({ from: 'GO:0005576' })
    expect(variables.v_A_i.process).toMatchObject({
      subject: `${SIDECAR_BASE_IRI}porter.ttl#process_flux_in`,
      isVersionOf: [],
      sources: [{ entity: `${SIDECAR_BASE_IRI}porter.ttl#Na_out`, location: 'GO:0005576', multiplier: 1 }],
      sinks: [{ entity: `${SIDECAR_BASE_IRI}porter.ttl#Na_in`, location: 'GO:0005737' }],
      mediators: [],
    })
    // The reverse leg, written with blank nodes: the rate into the extracellular side, from the cytoplasm.
    expect(variables.v_A_o).toMatchObject({ species: ['CHEBI:29101'], location: 'GO:0005576', from: 'GO:0005737' })
    expect(variables.v_A_o.process.subject).toMatch(/^_:/)
    expect(variables.v_A_o.process.mediators).toMatchObject([{ location: 'self' }])
    expect(variables.j_A).toMatchObject({ property: 'OPB:00318', species: [], location: 'GO:0005886', from: null })
    expect(variables.j_A.process.sinks).toMatchObject([{ entity: `${SIDECAR_BASE_IRI}porter.ttl#plasma_membrane` }])
    expect(variables.u.location).toBe('GO:0005886')
    expect(variables.v_A_i.id).toBe('flux_in')
    expect(variables.c_A_i).toMatchObject({ id: 'v4y7hdahd', subject: `${SIDECAR_BASE_IRI}porter.cellml#v4y7hdahd` })
  })

  it('reads a variable by its id under the name the math now gives it', async () => {
    const renamed = readToy('pool.cellml').replace('name="c_A"', 'name="conc_A"')
    const sidecar = await parseSidecar(readToy('pool.ttl'), { mathRef: 'pool.cellml:pool', cellml: renamed })
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(byVariable(sidecar).conc_A).toMatchObject({ id: 'v4rjndoly', property: 'OPB:00340' })
  })

  it('reads no variable from a <component>.<variable> subject', async () => {
    const sidecar = await parseSidecar(
      `${POOL_HEAD}m:pool.c_A bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf local:entity_self .`,
      { mathRef: 'pool.cellml:pool', cellml: readToy('pool.cellml') }
    )
    expect(sidecar.variables).toEqual([])
    const messages = sidecar.warnings.map((warning) => warning.message)
    expect(messages).toContain("The math has no variable with the id 'pool.c_A'.")
  })

  it('derives the mathRef from the subjects when none is given', async () => {
    const sidecar = await parseSidecar(readToy('wall.ttl'))
    expect(sidecar.mathRef).toBe('wall.cellml:wall')
  })

  it('reads named local entities, which are never taken for the component', async () => {
    const sidecar = await parseSidecar(readToy('pool.ttl'))
    expect(sidecar.mathRef).toBe('pool.cellml:pool')
    const withMath = await parseSidecar(readToy('pool.ttl'), { cellml: readToy('pool.cellml') })
    expect(withMath.warnings).toEqual([])
    expect(byVariable(withMath).area).toMatchObject({ location: 'self+GO:0005886' })
    expect(byVariable(withMath).area.entity).toEqual({ self: false, is: ['GO:0005886'], isPartOf: 'self' })
  })

  it('reads a blank-node entity the same way as a named one', async () => {
    const named = await parseSidecar(readToy('pool.ttl'), { mathRef: 'pool.cellml:pool', cellml: readToy('pool.cellml') })
    const text = readToy('pool.ttl').replace(
      'bqbiol:isPropertyOf local:entity_v4rjndoly .\n' +
        'local:entity_v4rjndoly bqbiol:is chebi:29101 ;\n    bqbiol:isPartOf local:entity_self .',
      'bqbiol:isPropertyOf [ bqbiol:is chebi:29101 ; bqbiol:isPartOf local:entity_self ] .'
    )
    expect(text).not.toContain('entity_v4rjndoly')
    const blank = await parseSidecar(text, { mathRef: 'pool.cellml:pool', cellml: readToy('pool.cellml') })
    expect(blank.warnings).toEqual([])
    expect(blank.variables).toEqual(named.variables)
  })

  it('reads a blank-node process the same way as a named one', async () => {
    const named = await parsePool(readToy('pool.ttl'))
    const text = readToy('pool.ttl').replace(
      'bqbiol:isPropertyOf local:process_v82dsevh3 .\nlocal:process_v82dsevh3 semsim:hasSinkParticipant ' +
        '[ semsim:hasPhysicalEntityReference local:Na_self ] .',
      'bqbiol:isPropertyOf [ semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference ' +
        '[ bqbiol:is chebi:29101 ; bqbiol:isPartOf local:entity_self ] ] ] .'
    )
    expect(text).not.toContain('process_v82dsevh3')
    const blank = await parsePool(text)
    expect(blank.warnings).toEqual([])
    const strip = ({ process, ...entry }) => entry
    expect(blank.variables.map(strip)).toEqual(named.variables.map(strip))
  })

  it('accepts a GO location given as bqbiol:isPartOf', async () => {
    const sidecar = await parseSidecar(
      `${POOL_HEAD}m:v4rjndoly bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf [ bqbiol:is chebi:29101 ; bqbiol:isPartOf go:0005737 ] .`,
      { mathRef: 'pool.cellml:pool', cellml: readToy('pool.cellml') }
    )
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(sidecar.variables[0]).toMatchObject({ species: ['CHEBI:29101'], location: 'GO:0005737' })
  })

  it('reads a named side as its GO term, the same as a bare one, its own quantities included', async () => {
    const named = await parsePool(
      `${POOL_HEAD}local:outside bqbiol:is go:0005576 .
local:inside bqbiol:is <http://purl.obolibrary.org/obo/GO_0005737> .
m:v4rjndoly bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf local:entity_v4rjndoly .
local:entity_v4rjndoly bqbiol:is chebi:29101 ; bqbiol:isPartOf local:outside .
m:v2f17r92n bqbiol:isVersionOf opb:00154 ; bqbiol:isPropertyOf local:outside .
m:v82dsevh3 bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf local:process_v82dsevh3 .
local:process_v82dsevh3 semsim:hasSourceParticipant local:source_v82dsevh3 ;
  semsim:hasSinkParticipant local:sink_v82dsevh3 .
local:source_v82dsevh3 semsim:hasPhysicalEntityReference local:entity_v82dsevh3_source .
local:entity_v82dsevh3_source bqbiol:is chebi:29101 ; bqbiol:isPartOf local:outside .
local:sink_v82dsevh3 semsim:hasPhysicalEntityReference local:entity_v82dsevh3 .
local:entity_v82dsevh3 bqbiol:is chebi:29101 ; bqbiol:isPartOf local:inside .`
    )
    const bare = await parsePool(
      `${POOL_HEAD}m:v4rjndoly bqbiol:isVersionOf opb:00340 ;
  bqbiol:isPropertyOf [ bqbiol:is chebi:29101 ; bqbiol:isPartOf go:0005576 ] .
m:v2f17r92n bqbiol:isVersionOf opb:00154 ; bqbiol:isPropertyOf [ bqbiol:is go:0005576 ] .
m:v82dsevh3 bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf [
  semsim:hasSourceParticipant [ semsim:hasPhysicalEntityReference [
    bqbiol:is chebi:29101 ; bqbiol:isPartOf go:0005576 ] ] ;
  semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference [
    bqbiol:is chebi:29101 ; bqbiol:isPartOf go:0005737 ] ] ] .`
    )
    expect(named.warnings).toEqual([])
    expect(bare.warnings).toEqual([])
    const project = (sidecar) =>
      sidecar.variables.map(({ variable, property, species, location, from }) => ({
        variable,
        property,
        species,
        location,
        from,
      }))
    expect(project(named)).toEqual(project(bare))
    expect(byVariable(named)).toMatchObject({
      c_A: { species: ['CHEBI:29101'], location: 'GO:0005576' },
      volume: { species: [], location: 'GO:0005576' },
      v_A: { species: ['CHEBI:29101'], location: 'GO:0005737', from: 'GO:0005576' },
    })
    expect(byVariable(named).c_A.entity.isPartOf).toBe('GO:0005576')
  })

  it('reads the module itself as self, though a transporter is part of the plasma membrane', async () => {
    const porter = readToy('porter.ttl').replace(
      'm:vay4adytm bqbiol:isVersionOf <http://identifiers.org/opb/OPB_00506> ;\n' +
        '    bqbiol:isPropertyOf [ bqbiol:is <http://purl.obolibrary.org/obo/GO_0005886> ] .',
      'm:vay4adytm bqbiol:isVersionOf <http://identifiers.org/opb/OPB_00506> ;\n' +
        '    bqbiol:isPropertyOf local:entity_self .'
    )
    expect(porter).toContain('isPropertyOf local:entity_self .')
    const sidecar = await parseSidecar(porter, { mathRef: 'porter.cellml:porter', cellml: readToy('porter.cellml') })
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(byVariable(sidecar).u).toMatchObject({ location: 'self', species: [] })
    expect(byVariable(sidecar).u.entity.self).toBe(true)
    expect(byVariable(sidecar).v_A_o.process.mediators).toMatchObject([{ location: 'self' }])
  })

  it('reads entities several variables share the same as the older entities of one variable each', async () => {
    const lean = await parsePool(readToy('pool.ttl'))
    const older = await parsePool(`${POOL_HEAD}
m:v4rjndoly bqbiol:isVersionOf opb:00340 ;
    bqbiol:isPropertyOf local:entity_v4rjndoly .
local:entity_v4rjndoly bqbiol:is chebi:29101 ;
    bqbiol:isPartOf local:entity_self .
m:v82dsevh3 bqbiol:isVersionOf opb:00592 ;
    bqbiol:isPropertyOf local:process_v82dsevh3 .
local:process_v82dsevh3 semsim:hasSinkParticipant local:sink_v82dsevh3 .
local:sink_v82dsevh3 semsim:hasPhysicalEntityReference local:entity_v82dsevh3 .
local:entity_v82dsevh3 bqbiol:is chebi:29101 ;
    bqbiol:isPartOf local:entity_self .
m:v2f17r92n bqbiol:isVersionOf opb:00154 ;
    bqbiol:isPropertyOf local:entity_self .
m:v1l1fufqx bqbiol:isVersionOf opb:00295 ;
    bqbiol:isPropertyOf local:entity_v1l1fufqx .
local:entity_v1l1fufqx bqbiol:is go:0005886 ;
    bqbiol:isPartOf local:entity_self .
`)
    expect(lean.warnings).toEqual([])
    expect(older.warnings).toEqual([])
    const project = ({ variable, property, species, location, from }) => ({
      variable,
      property,
      species,
      location,
      from,
    })
    expect(lean.variables.map(project)).toEqual(older.variables.map(project))
    const { c_A, v_A } = byVariable(lean)
    expect(v_A.process.sinks[0].entity).toBe(`${SIDECAR_BASE_IRI}pool.ttl#Na_self`)
    expect(c_A.location).toBe('self')
  })

  it('still reads an older side-car whose flows are density flow rates, OPB:00593', async () => {
    const older = await parsePool(readToy('pool.ttl').replace('opb:00592', 'opb:00593'))
    expect(older.warnings).toEqual([])
    expect(byVariable(older).v_A).toMatchObject({ property: 'OPB:00593', species: ['CHEBI:29101'], location: 'self' })
    expect(isMolarFlow(byVariable(older).v_A.property)).toBe(true)
  })

  it('ignores a compartment’s kind of space, which only placement says', async () => {
    const text = readToy('pool.ttl').replace(
      'local:entity_self bqbiol:is sbo:0000290 .',
      'local:entity_self bqbiol:is sbo:0000290 ; bqbiol:isVersionOf go:0005576 .'
    )
    const spaced = await parsePool(text)
    const plain = await parsePool(readToy('pool.ttl'))
    expect(spaced.warnings).toEqual([])
    expect(spaced.component).not.toHaveProperty('spaceKind')
    expect(spaced.variables).toEqual(plain.variables)
  })

  it('collects problems as warnings', async () => {
    const sidecar = await parseSidecar(
      `${POOL_HEAD}m:vnoprop01 bqbiol:isPropertyOf local:entity_self .
m:vnoloc001 bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf [ bqbiol:is chebi:29101 ] .
m:vodd00001 bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf [ bqbiol:is chebi:29101 , <http://identifiers.org/uniprot/P11168> ; bqbiol:isPartOf local:entity_self ] .
m:unknown_id bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf local:entity_self .
m:stray bqbiol:is chebi:29101 .`,
      {
        mathRef: 'pool.cellml:pool',
        cellml: readToy('pool.cellml').replace(
          '<variable name="t"',
          '<variable id="vnoprop01" name="no_property"/><variable id="vnoloc001" name="no_location"/>' +
            '<variable id="vodd00001" name="odd"/><variable name="t"'
        ),
      }
    )
    const messages = sidecar.warnings.map((warning) => `${warning.subject?.split('#')[1]}: ${warning.message}`)
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^vnoprop01: No OPB property/),
        expect.stringMatching(/^vnoloc001: The entity has no location/),
        expect.stringMatching(/^vodd00001: Unrecognised entity terms: uniprot:P11168/),
        expect.stringMatching(/^unknown_id: The math has no variable with the id 'unknown_id'/),
        expect.stringMatching(/^stray: The subject is neither/),
      ])
    )
    expect(sidecar.warnings).toHaveLength(5)
    expect(byVariable(sidecar).odd.location).toBe('self')
  })

  it('reads a sink-only process into the module itself, and a sink that is part of it', async () => {
    const sidecar = await parsePool(
      `${POOL_HEAD}m:v82dsevh3 bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf local:process_v82dsevh3 .
local:process_v82dsevh3 semsim:hasSinkParticipant local:sink_v82dsevh3 .
local:sink_v82dsevh3 semsim:hasPhysicalEntityReference local:entity_self .
m:v1l1fufqx bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf local:process_v1l1fufqx .
local:process_v1l1fufqx semsim:hasSinkParticipant local:sink_v1l1fufqx .
local:sink_v1l1fufqx semsim:hasPhysicalEntityReference local:entity_v1l1fufqx .
local:entity_v1l1fufqx bqbiol:is go:0005886 ; bqbiol:isPartOf local:entity_self .`
    )
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(byVariable(sidecar).v_A).toMatchObject({ species: [], location: 'self', from: null })
    expect(byVariable(sidecar).v_A.entity.self).toBe(true)
    expect(byVariable(sidecar).area).toMatchObject({ location: 'self+GO:0005886' })
  })

  it('reads a process isVersionOf as the process’s, never as a variable', async () => {
    const sidecar = await parsePool(
      `${POOL_HEAD}m:v82dsevh3 bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf local:process_v82dsevh3 .
local:process_v82dsevh3 semsim:hasSinkParticipant local:sink_v82dsevh3 ; bqbiol:isVersionOf go:0005412 .
local:sink_v82dsevh3 semsim:hasPhysicalEntityReference local:entity_self .`
    )
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
    expect(sidecar.unresolved).toEqual([])
    expect(sidecar.variables.map((entry) => entry.variable)).toEqual(['v_A'])
    expect(byVariable(sidecar).v_A.process.isVersionOf).toEqual(['GO:0005412'])
  })

  it('warns on two sinks, leaving the flow unlocated, and on a multiplier other than 1', async () => {
    const sidecar = await parsePool(
      `${POOL_HEAD}m:v82dsevh3 bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf local:process_v82dsevh3 .
local:process_v82dsevh3 semsim:hasSinkParticipant local:sink_v82dsevh3 , local:sink_2 .
local:sink_v82dsevh3 semsim:hasPhysicalEntityReference local:entity_self .
local:sink_2 semsim:hasPhysicalEntityReference [ bqbiol:is go:0005737 ] .
m:v1l1fufqx bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf local:process_v1l1fufqx .
local:process_v1l1fufqx semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference local:entity_self ; semsim:hasMultiplier 2.0 ] .
local:sink_1 semsim:hasMultiplier 1.0 .`
    )
    const messages = sidecar.warnings.map((warning) => warning.message)
    expect(messages).toContain('Expected one sink participant, found 2.')
    expect(messages).toContain('A participant has multiplier 2; it is read as 1.')
    expect(messages).toContain('The subject is neither the component, a variable nor an entity.')
    expect(byVariable(sidecar).v_A).toMatchObject({ location: null, species: [] })
    expect(byVariable(sidecar).area).toMatchObject({ location: 'self' })
  })

  it('warns when a flow is borne by an entity or a level by a process, still reading them', async () => {
    const sidecar = await parsePool(
      `${POOL_HEAD}m:v82dsevh3 bqbiol:isVersionOf opb:00592 ; bqbiol:isPropertyOf [ bqbiol:is go:0005737 ] .
m:v4rjndoly bqbiol:isVersionOf opb:00340 ; bqbiol:isPropertyOf [ semsim:hasSinkParticipant
    [ semsim:hasPhysicalEntityReference [ bqbiol:is chebi:29101 ; bqbiol:isPartOf go:0005737 ] ] ] .`
    )
    expect(sidecar.warnings.map((warning) => warning.message)).toEqual([
      'The flow is borne by an entity, not a process.',
      'The process bears OPB:00340, not a flow.',
    ])
    expect(byVariable(sidecar).v_A.location).toBe('GO:0005737')
    expect(byVariable(sidecar).c_A).toMatchObject({ species: ['CHEBI:29101'], location: 'GO:0005737' })
  })

  it('warns when local:entity_self is missing or disagrees with the component', async () => {
    const missing = await parsePool(readToy('pool.ttl').replace('local:entity_self bqbiol:is sbo:0000290 .', ''))
    expect(missing.warnings.map((warning) => warning.message)).toEqual([
      'local:entity_self does not say what the module is.',
    ])
    const other = await parsePool(readToy('pool.ttl').replace('local:entity_self bqbiol:is sbo:0000290', 'local:entity_self bqbiol:is go:0005886'))
    expect(other.warnings.map((warning) => warning.message)).toEqual([
      'local:entity_self and the component disagree on what the module is.',
    ])
    expect(other.component.kind).toBe('compartment')
    expect(byVariable(other).volume.location).toBe('self')
  })

  it('warns on a syntax error, a missing component and a wrong file', async () => {
    const broken = await parseSidecar('m:pool bqbiol:is .', { mathRef: 'pool.cellml:pool' })
    expect(broken.variables).toEqual([])
    expect(broken.warnings[0].message).toMatch(/Could not parse/)

    const noComponent = await parseSidecar(readToy('pool.ttl'), { mathRef: 'pool.cellml:tank' })
    expect(noComponent.component).toBeNull()
    expect(noComponent.warnings.map((w) => w.message)).toContain("No component subject '#tank' found.")

    const otherFile = await parseSidecar(readToy('pool.ttl'), { mathRef: 'tank.cellml:pool' })
    expect(otherFile.warnings[0].message).toMatch(/not 'tank\.cellml'/)
  })

  it('keys several sidecars by mathRef', async () => {
    const sidecars = await parseSidecars([
      { text: readToy('pool.ttl'), mathRef: 'pool.cellml:pool' },
      { text: readToy('wall.ttl') },
    ])
    expect([...sidecars.keys()]).toEqual(['pool.cellml:pool', 'wall.cellml:wall'])
  })
})

describe('helpers', () => {
  it('splits subjects and derives component kinds', () => {
    expect(splitSubject('https://x.org/a/b%20c.cellml#comp.v')).toEqual({ file: 'b c.cellml', fragment: 'comp.v' })
    expect(splitSubject('https://x.org/a')).toBeNull()
    expect(componentKind(['uniprot:P1'])).toBe('transporter')
    expect(componentKind(['GO:0005886'])).toBe('membrane')
    expect(componentKind(['SBO:0000290'])).toBe('compartment')
    expect(componentKind([])).toBeNull()
  })
})

describe('places that are none of the three every cell has', () => {
  const duct = () => parseSidecar(readToy('duct.ttl'), { mathRef: 'duct.cellml:duct', cellml: readToy('duct.cellml') })
  const located = (sidecar) => Object.fromEntries(sidecar.variables.map((entry) => [entry.variable, [entry.location, entry.from ?? null]]))

  it('reads any GO term a species is part of as where the species is, named or bare', async () => {
    const sidecar = await duct()
    expect(located(sidecar)).toEqual({
      c_A_a: ['GO:0001750', null],
      c_A_b: ['GO:0001917', null],
      v_A_a: ['GO:0001750', 'GO:0001917'],
      v_A_b: ['GO:0001917', 'GO:0001750'],
    })
    expect(sidecar.warnings.filter(({ message }) => /Unrecognised|no location/.test(message))).toEqual([])
  })

  it('reads one beside a species in the same entity, but not a GO term that is all an entity is', async () => {
    const beside = await parsePool(`${POOL_HEAD}m:v4y7hdahd bqbiol:isVersionOf opb:OPB_00340 ;
    bqbiol:isPropertyOf [ bqbiol:is chebi:29101 , go:0001750 ] .`.replace('m:v4y7hdahd', `m:${readToy('pool.cellml').match(/variable id="([^"]+)" name="c_A"/)[1]}`))
    expect(beside.variables[0].location).toBe('GO:0001750')
    const alone = await parsePool(`${POOL_HEAD}m:${readToy('pool.cellml').match(/variable id="([^"]+)" name="c_A"/)[1]} bqbiol:isVersionOf opb:OPB_00340 ;
    bqbiol:isPropertyOf [ bqbiol:is go:0001750 ] .`)
    expect(alone.variables[0]?.location ?? null).toBeNull()
  })
})

describe('a tube’s two ends', () => {
  const pipe = (text = readToy('pipe.ttl')) => parseSidecar(text, { mathRef: 'duct.cellml:duct', cellml: readToy('duct.cellml') })
  const located = (sidecar) => Object.fromEntries(sidecar.variables.map((entry) => [entry.variable, [entry.location, entry.from ?? null]]))

  it('reads the place a process takes from as the upstream end, and where it delivers as the downstream', async () => {
    const sidecar = await pipe()
    expect(located(sidecar)).toEqual({
      c_A_a: ['end:upstream', null],
      c_A_b: ['end:downstream', null],
      v_A_a: ['end:upstream', null],
      v_A_b: ['end:downstream', 'end:upstream'],
    })
    expect(sidecar.warnings.map(({ message }) => message)).toEqual([])
  })

  it('reads a place a process takes from and another delivers to as neither end, with a warning', async () => {
    const back = `${readToy('pipe.ttl')}
local:back_Na semsim:hasSourceParticipant [ semsim:hasPhysicalEntityReference local:Na_down ] ;
    semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference local:Na_up ] .
m:ca bqbiol:isPropertyOf local:Na_up .`
    const sidecar = await pipe(back)
    expect(sidecar.variables.find((entry) => entry.variable === 'c_A_a').location).toBeNull()
    expect(sidecar.warnings.map(({ message }) => message)).toContain(
      'A process takes from this place and another delivers to it, so it is neither end of a tube.'
    )
  })

  it('takes the ends from the tube’s stated direction, so a flow against it keeps its place', async () => {
    // As a diffusion module's v_up = −v_down: the flow into the upstream end, from the downstream end.
    const against = readToy('pipe.ttl').replace(
      'local:process_va semsim:hasSinkParticipant',
      'local:process_va semsim:hasSourceParticipant [ semsim:hasPhysicalEntityReference local:Na_down ] ;\n    semsim:hasSinkParticipant'
    )
    const stated = `${against}
local:tube semsim:hasSourceParticipant [ semsim:hasPhysicalEntityReference local:upstream ] ;
    semsim:hasSinkParticipant [ semsim:hasPhysicalEntityReference local:downstream ] .`
    expect(located(await pipe(stated))).toEqual({
      c_A_a: ['end:upstream', null],
      c_A_b: ['end:downstream', null],
      v_A_a: ['end:upstream', 'end:downstream'],
      v_A_b: ['end:downstream', 'end:upstream'],
    })
    expect(located(await pipe(against)).c_A_a[0]).toBeNull()
  })
})
