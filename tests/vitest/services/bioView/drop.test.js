import { describe, expect, it } from 'vitest'

import {
  AREA_SNAP,
  clearedOfSite,
  dropSites,
  nearestSite,
  patchBioView,
  planRelayout,
  writeBioView,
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

describe('clearedOfSite', () => {
  it('drops the site, the order and the retired placement fields, keeping the rest', () => {
    const bioView = { site: 'pieces/pm.top', order: 2, role: 'membraneProtein', cell: 'c', rect: {}, skin: 'pump' }
    expect(clearedOfSite(bioView)).toEqual({ skin: 'pump' })
  })
})

describe('writeBioView', () => {
  const flowWith = (data) => {
    const written = []
    const node = { id: 'n', data }
    return {
      written,
      findNode: (id) => (id === 'n' ? node : undefined),
      updateNodeData: (id, next, options) => written.push({ id, next, options }),
    }
  }

  it('sets a node’s bioView, or removes it', () => {
    const flow = flowWith({ name: 'N', bioView: { skin: 'a' } })
    writeBioView(flow, 'n', { skin: 'b' })
    writeBioView(flow, 'n', undefined)
    expect(flow.written).toEqual([
      { id: 'n', next: { name: 'N', bioView: { skin: 'b' } }, options: { replace: true } },
      { id: 'n', next: { name: 'N' }, options: { replace: true } },
    ])
  })

  it('leaves a node that isn’t there', () => {
    const flow = flowWith({})
    writeBioView(flow, 'gone', {})
    expect(flow.written).toEqual([])
  })
})
