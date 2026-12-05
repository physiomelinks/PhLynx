import { describe, expect, it } from 'vitest'

import {
  AREA_SNAP,
  dropSites,
  nearestSite,
  neighbourNodes,
  patchBioView,
  planRelayout,
  planSiteBind,
  planUnbind,
  replacedOccupant,
} from '../../../../src/services/bioView/drop.js'
import { getBuiltInPieceTemplate } from '../../../../src/services/bioView/pieces/builtInTemplates.js'
import { layoutPieces, pieceKey } from '../../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../../src/services/bioView/pieces/model.js'

describe('laying the physiological view out again', () => {
  it('sends loose modules back to the tray or the cards, keeping skins and sites, and drops retired fields', () => {
    const bioViews = new Map([
      ['a', { role: 'membraneProtein', skin: 'pump', facet: 'lateral', at: 'left', position: { x: 1, y: 2 } }],
      ['b', { skin: 'channel' }],
      ['c', undefined],
      ['bound', { site: 'pieces/plasma-membrane.apical', order: 2 }],
      ['cell', { rect: { x: 0, y: 0, width: 1, height: 1 }, added: true }],
    ])
    expect(Object.fromEntries(planRelayout(bioViews))).toEqual({
      a: { skin: 'pump' },
      cell: {},
    })
  })

  it('drops fields set to undefined when patching', () => {
    expect(patchBioView({ site: 'pieces/x', order: 1 }, { order: undefined, skin: 'pump' })).toEqual({
      site: 'pieces/x',
      skin: 'pump',
    })
  })
})

describe('a drop in a fold', () => {
  const lumen = { id: 'lumen', kind: 'compartment', label: 'Lumen', docks: [{ on: 't-tubule', face: 'outside' }] }
  const laidOut = (extra) => {
    const { pieces, errors } = validatePieces([...getBuiltInPieceTemplate('cardiomyocyte').pieces, ...extra])
    expect(errors).toEqual([])
    return layoutPieces(pieces)
  }
  const middleOf = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 })

  it('goes in the compartment filling its lumen, once the slots down its walls have had their chance', () => {
    const { places, sites } = laidOut([lumen])
    const targets = dropSites(sites)
    const rect = places.get(pieceKey('lumen')).rect
    expect(nearestSite(targets, middleOf(rect))).toMatchObject({
      ref: 'pieces/lumen',
      area: 'compartment',
      lumen: true,
    })
    const wall = targets.find((target) => target.type === 'slot' && target.ref === 'pieces/t-tubule')
    expect(nearestSite(targets, wall)).toMatchObject({ ref: 'pieces/t-tubule', type: 'slot' })
    // In the lumen, but by a wall's slot.
    const by = { x: Math.min(Math.max(wall.x, rect.x + 1), rect.x + rect.width - 1), y: wall.y }
    expect(Math.hypot(by.x - wall.x, by.y - wall.y)).toBeLessThanOrEqual(AREA_SNAP)
    expect(nearestSite(targets, by)).toMatchObject({ ref: 'pieces/t-tubule', type: 'slot' })
  })

  it('goes down its walls with nothing in its lumen', () => {
    const { places, sites } = laidOut([])
    const cell = places.get(pieceKey('sarcolemma'))
    const { at, half, depth } = cell.folds[0]
    const point = middleOf({ x: cell.rect.x + at - half, y: cell.rect.y, width: 2 * half, height: depth })
    expect(nearestSite(dropSites(sites), point)).toMatchObject({ ref: 'pieces/t-tubule', type: 'slot' })
  })
})

describe('a compartment holding several modules', () => {
  const cardiomyocyte = getBuiltInPieceTemplate('cardiomyocyte').pieces
  const node = (id, site, extra = {}) => ({ id, data: { name: id, bioView: { site, ...extra } } })
  const nodes = [
    node('cyto', 'pieces/myocyte', { order: 0 }),
    node('ca-pool', 'pieces/myocyte', { order: 1 }),
    node('wall', 'pieces/sarcolemma'),
    node('cav', 'pieces/sarcolemma.surface', { order: 0 }),
  ]
  const laidOut = (all = nodes) => layoutPieces(cardiomyocyte, { nodes: all })
  const siteOf = (ref, all = nodes) => dropSites(laidOut(all).sites).find((target) => target.ref === ref)
  const bioViews = (all = nodes) => new Map(all.map((each) => [each.id, each.data.bioView]))

  it('is drawn as its first module, the others in a row inside it that can be dragged out', () => {
    const { places } = laidOut()
    expect(places.get('cyto')).toMatchObject({ kind: 'cell', site: 'pieces/myocyte' })
    expect(places.get('ca-pool')).toMatchObject({ kind: 'cytosolic', symbol: true, cell: 'cyto', order: 1 })
    expect(siteOf('pieces/myocyte')).toMatchObject({ occupant: 'cyto', occupants: ['cyto', 'ca-pool'] })
  })

  it('takes a module dropped on it beside those there, replacing only a placeholder', () => {
    const site = siteOf('pieces/myocyte')
    expect(replacedOccupant(site, 'new')).toBe(null)
    expect(replacedOccupant(site, 'new', (id) => id === 'cyto')).toBe('cyto')
    // A membrane takes one module, so one dropped on it replaces the one there.
    expect(replacedOccupant(siteOf('pieces/sarcolemma'), 'new')).toBe('wall')
  })

  it('puts a module joining it after those there, and one replacing its own module first', () => {
    const all = [...nodes, node('na-pool', null)]
    const site = siteOf('pieces/myocyte', all)
    const bind = (replaced) =>
      planSiteBind({ id: 'na-pool', site, layout: laidOut(all).places, bioViews: bioViews(all), replaced })
    const orders = (plan) => Object.fromEntries([...plan].map(([id, bioView]) => [id, bioView.order]))
    expect(orders(bind(null))).toEqual({ 'na-pool': 2, cyto: 0, 'ca-pool': 1 })
    expect(orders(bind('cyto'))).toEqual({ 'na-pool': 0, 'ca-pool': 1 })
  })

  it('gives a protein on its membrane every module in it as a neighbour', () => {
    const neighbours = [{ ref: 'pieces/myocyte', relation: 'inside' }]
    const found = neighbourNodes(dropSites(laidOut().sites), neighbours, { id: 'cav' })
    expect(found.map(({ id }) => id)).toEqual(['cyto', 'ca-pool'])
  })

  it('keeps its own module first when one beside it is dragged out', () => {
    const plan = planUnbind({ id: 'ca-pool', layout: laidOut().places, bioViews: bioViews() })
    expect(plan.get('cyto')).toMatchObject({ order: 0 })
    expect(plan.get('ca-pool').site).toBeUndefined()
  })
})
