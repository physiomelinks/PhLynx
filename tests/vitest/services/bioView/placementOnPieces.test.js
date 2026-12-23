import { describe, expect, it } from 'vitest'

import { addZone } from '../../../../src/services/bioView/pieces/edits.js'
import { topologyOf } from '../../../../src/services/bioView/pieces/topology.js'
import { locatePlace, preparePlacement } from '../../../../src/services/bioView/placement.js'
import { CONTAINER, GO } from '../../../../src/services/annotations/iris.js'
import PLACES from '../../fixtures/piecePlaces.json'
import { template, valid } from '../../helpers/pieces.js'

const CARDIOMYOCYTE = template('cardiomyocyte')
const ROD = template('rod-photoreceptor')
const CHEMICAL_SYNAPSE = template('chemical-synapse')
const TWO_CELL_EPITHELIUM = template('two-cell-epithelium')

/** A node bound to a site, as a drop leaves it. */
const boundTo = (site) => ({ id: `on:${site}`, data: { name: 'm', bioView: { site } } })

/** A place compared on what locating reads: its key's path, its kind, what it answers to, its facets and sides. */
const comparable = (place) => ({
  key: place.key.replace(/^site:[^/]+\//, ''),
  kind: place.kind,
  as: [...place.as].sort(),
  ...(place.facets && { facets: [...place.facets].sort() }),
  ...(place.sides?.length && { sides: [...place.sides].sort() }),
})

/**
 * Each site's places on a built-in template, through locatePlace, against those recorded from the old templates
 * (schema 1-3) before they were removed (fixtures/piecePlaces.json, its paths since renamed to the built-ins' ids): the
 * pieces mean what those templates did.
 */
function compare(templateId, raw) {
  const pieces = valid(raw)
  const prepared = preparePlacement({ pieces })
  const paths = topologyOf(pieces).sites.map((site) => site.path)
  const recorded = Object.entries(PLACES[templateId])
  for (const [path, places] of recorded) {
    expect(paths, `${templateId}: ${path}`).toContain(path)
    expect(locatePlace(boundTo(`pieces/${path}`), prepared).map(comparable), `${templateId}: ${path}`).toEqual(places)
  }
  return recorded.map(([path]) => path)
}

describe('places of nodes on the built-in templates’ sites, as the old templates gave them', () => {
  it('match the cardiomyocyte’s, through its fold, cleft and organelle', () => {
    const compared = compare('cardiomyocyte', CARDIOMYOCYTE)
    expect(compared).toContain('t-tubule')
    expect(compared).toContain('sr-membrane.network')
  })

  it('match the chemical synapse’s', () => {
    compare('chemical-synapse', CHEMICAL_SYNAPSE)
  })

  it('match the two-cell epithelium’s, annotated sides and all', () => {
    compare('two-cell-epithelium', TWO_CELL_EPITHELIUM)
  })

  it('match the rod’s, but for its membrane, which no longer meets an inside it has none of', () => {
    compare('rod-photoreceptor', ROD)
    const prepared = preparePlacement({ pieces: valid(ROD) })
    expect(locatePlace(boundTo('pieces/plasma-membrane'), prepared)).toEqual([
      expect.objectContaining({ key: 'site:pieces/plasma-membrane', kind: 'membrane', as: ['self'] }),
    ])
  })
})

describe('a microdomain', () => {
  // The fixture's cleft gained the cytosol since it was recorded (#1297).
  it('reaches the inside it lies open to as cytoplasm', () => {
    const prepared = preparePlacement({ pieces: valid(CARDIOMYOCYTE) })
    expect(locatePlace(boundTo('pieces/cleft'), prepared).map(({ key, kind, as }) => [key, kind, as])).toEqual([
      ['site:pieces/cleft', 'region', ['self']],
      ['site:pieces/myocyte', 'cytosol', [GO.cytoplasm]],
    ])
  })
})

describe('a zone', () => {
  const placesIn = (holds) => {
    const { pieces, id } = addZone(valid(CARDIOMYOCYTE), 'myocyte', holds)
    const prepared = preparePlacement({ pieces: valid(pieces) })
    return locatePlace(boundTo(`pieces/${id}`), prepared).map(({ key, kind, as }) => [key, kind, as])
  }

  it('puts a flux zone’s module in its compartment’s cytoplasm, with no state of its own there', () => {
    expect(placesIn('flux')).toEqual([
      ['site:pieces/zone', 'cytosolic', []],
      ['site:pieces/myocyte', 'cytosol', [GO.cytoplasm, CONTAINER]],
    ])
  })

  it('gives a state zone’s module its compartment’s state as its own', () => {
    expect(placesIn('state')).toEqual([
      ['site:pieces/zone', 'cytosolic', []],
      ['site:pieces/myocyte', 'cytosol', ['self', GO.cytoplasm, CONTAINER]],
    ])
  })
})

describe('relative sides on an organelle', () => {
  it('put a protein on the SR membrane between the SR lumen inside and the cytosol outside', () => {
    const prepared = preparePlacement({ pieces: valid(CARDIOMYOCYTE) })
    const places = locatePlace(boundTo('pieces/sr-membrane.network'), prepared)
    expect(places.map(({ key, kind, as }) => [key, kind, as])).toEqual([
      ['site:pieces/sr-membrane.network', 'membraneProtein', []],
      ['site:pieces/sr', 'cytosol', [GO.cytoplasm]],
      ['site:pieces/sr-membrane', 'membrane', [GO.plasmaMembrane]],
      ['site:pieces/myocyte', 'cytosol', [GO.extracellularRegion]],
    ])
  })

  it('leave a node bound to a site the pieces don’t offer unplaced by them', () => {
    const prepared = preparePlacement({ pieces: valid(CARDIOMYOCYTE) })
    expect(locatePlace(boundTo('pieces/nowhere'), prepared)).toEqual([])
  })
})
