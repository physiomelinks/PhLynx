/**
 * The contract CUFLynx's round-trip test relies on (src/services/exchange/cuflynx.js). The fixture is the archive
 * CUFLynx's `/api/phlynx/send` builds from its `resources/3compartment.omex` with `source: "as_imported"`; regenerate
 * it when CUFLynx's send changes.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import JSZip from 'jszip'
import { createPinia, setActivePinia } from 'pinia'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { openOmex, roundTripOmex } from '../../../../src/services/exchange/cuflynx.js'
import { patchUnderscoreTagSelectors } from '../../helpers/happyDom.js'

const FIXTURE = path.resolve(process.cwd(), 'tests/resources/cuflynx/3compartment_study.omex')

async function fixtureBuffer() {
  const bytes = await readFile(FIXTURE)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}

function membersOf(zip) {
  return Object.keys(zip.files).filter((name) => !zip.files[name].dir)
}

describe('the CUFLynx exchange', () => {
  // happy-dom can't match `map_variables`; browsers, and the jsdom CUFLynx's bridge uses, can.
  let restoreSelectors
  beforeAll(() => {
    restoreSelectors = patchUnderscoreTagSelectors()
  })
  afterAll(() => restoreSelectors())

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('opens what CUFLynx sends and keeps every file it does not write itself', async () => {
    const { result, preservedExtras } = await openOmex(await fixtureBuffer())

    expect(result.files.cellml).toBe('3compartment_flat.cellml')
    expect(result.files.study).toBe('3compartment_flat_cuflynx_study.json')
    expect(preservedExtras.map((entry) => entry.location).sort()).toEqual([
      '3compartment_flat_cuflynx_study.json',
      '3compartment_flat_params_for_id.json',
      '3compartment_obs_data.json',
      'module_config.json',
    ])
  })

  it('sends back every file CUFLynx sent, unchanged, with its own flow snapshot', async () => {
    const buffer = await fixtureBuffer()
    const sent = await JSZip.loadAsync(buffer)
    const { blob, report } = await roundTripOmex(buffer)
    const returned = await JSZip.loadAsync(await blob.arrayBuffer())

    const returnedMembers = membersOf(returned)
    expect(report.returned_members).toEqual(expect.arrayContaining(returnedMembers))
    expect(returnedMembers).toContain('flow-snapshot.json')
    for (const location of membersOf(sent)) {
      if (location === 'manifest.xml') continue
      expect(returnedMembers, location).toContain(location)
      expect(await returned.file(location).async('string'), location).toBe(await sent.file(location).async('string'))
    }
  })

  it('puts the model on the canvas through the import a link opens it with, and sends that canvas back', async () => {
    const { blob, report } = await roundTripOmex(await fixtureBuffer())

    expect(report.opened).toBe(true)
    expect(report.flow_snapshot).toBeNull()
    expect(report.canvas_nodes.length).toBeGreaterThan(1)
    expect(report.canvas_edges).toBeGreaterThan(0)
    const returned = await JSZip.loadAsync(await blob.arrayBuffer())
    const snapshot = JSON.parse(await returned.file('flow-snapshot.json').async('string'))
    expect(snapshot.nodeData.map((node) => node.data.name)).toEqual(report.canvas_nodes)
    expect(snapshot.edges).toHaveLength(report.canvas_edges)
  })

  it('opens a study whose workflow targets a plain CellML model, and sends the workflow back whole', async () => {
    const zip = await JSZip.loadAsync(await fixtureBuffer())
    const studyLocation = '3compartment_flat_cuflynx_study.json'
    const study = JSON.parse(await zip.file(studyLocation).async('string'))
    const model = await zip.file('3compartment_flat.cellml').async('string')
    const sent = {
      [studyLocation]: JSON.stringify({ ...study, workflow: 'workflow/calibration_workflow.json' }),
      'workflow/calibration_workflow.json': JSON.stringify({
        schema_version: 1,
        target: { cellml_model_path: 'inputs/_target/3compartment_flat.cellml' },
      }),
      'workflow/inputs/_target/3compartment_flat.cellml': model,
    }
    for (const [location, text] of Object.entries(sent)) zip.file(location, text)
    const entries =
      '<content location="./workflow/calibration_workflow.json" format="application/json"/>' +
      '<content location="./workflow/inputs/_target/3compartment_flat.cellml" format="http://identifiers.org/combine.specifications/cellml"/>'
    const manifest = await zip.file('manifest.xml').async('string')
    zip.file('manifest.xml', manifest.replace('</omexManifest>', `${entries}</omexManifest>`))

    const { blob, report } = await roundTripOmex(await zip.generateAsync({ type: 'arraybuffer' }))

    expect(report.cellml).toBe('3compartment_flat.cellml')
    expect(report.canvas_nodes.length).toBeGreaterThan(1)
    expect(report.canvas_edges).toBeGreaterThan(0)
    const returned = await JSZip.loadAsync(await blob.arrayBuffer())
    for (const [location, text] of Object.entries(sent)) {
      expect(await returned.file(location)?.async('string'), location).toBe(text)
    }
  })
})
