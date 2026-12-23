import { describe, expect, it } from 'vitest'

import { catalogueGroups, unclaimedGroups } from '../../../../src/services/library/catalogueTree'

const entry = (category, type, version, title = '') => ({
  id: `repo:${type}/${version}`,
  category,
  module_type: type,
  version,
  title,
})

const MODULES = [
  entry('vessels/compartments', 'venous', 'vp'),
  entry('vessels/compartments', 'arterial', 'pp', 'Pressure-pressure artery'),
  entry('heart', 'heart', 'vp'),
  entry('vessels/compartments', 'arterial', 'vv'),
]

describe('catalogueGroups', () => {
  it('groups by category, then module type, with the versions of a type on one card', () => {
    const groups = catalogueGroups(MODULES, () => undefined)
    expect(groups.map(({ label, componentFile }) => [label, componentFile])).toEqual([
      ['heart', 'catalogue:heart'],
      ['vessels / compartments', 'catalogue:vessels/compartments'],
    ])
    const vessels = groups[1]
    expect(vessels.cards.map(({ label, versions }) => [label, versions.map(({ version }) => version)])).toEqual([
      ['arterial', ['pp', 'vv']],
      ['venous', ['vp']],
    ])
    expect(vessels.catalogue).toHaveLength(3)
  })

  it("shows a version once the library has its module, labelled by its title when it has one", () => {
    const library = new Map([
      ['arterial:pp', { moduleRef: 'arterial:pp', mathRef: 'a.cellml:pp' }],
      ['arterial:vv', { moduleRef: 'arterial:vv', mathRef: 'a.cellml:vv' }],
    ])
    const [, vessels] = catalogueGroups(MODULES, (ref) => library.get(ref))
    const [arterial, venous] = vessels.cards
    expect(arterial.modules.map(({ moduleRef, moduleSubtype, versionLabel }) => [moduleRef, moduleSubtype, versionLabel])).toEqual([
      ['arterial:pp', 'pp', 'Pressure-pressure artery'],
      ['arterial:vv', 'vv', null],
    ])
    expect(venous.modules).toEqual([])
  })
})

describe('unclaimedGroups', () => {
  it("drops the catalogue's modules from the library's groups, the others on their math, and groups left empty", () => {
    const groups = [
      {
        componentFile: 'a.cellml',
        cards: [
          {
            cardKey: 'a',
            modules: [
              { moduleRef: 'arterial:pp', mathRef: 'a.cellml:pp' },
              { moduleRef: 'pp:default', mathRef: 'a.cellml:pp' },
            ],
          },
        ],
      },
      {
        componentFile: 'b.cellml',
        cards: [{ cardKey: 'b', modules: [{ moduleRef: 'arterial:pp:ns' }, { moduleRef: 'mine:x' }] }],
      },
    ]
    const left = unclaimedGroups(groups, new Set(['arterial:pp']))
    expect(left.map(({ componentFile }) => componentFile)).toEqual(['b.cellml'])
    expect(left[0].cards[0].modules).toHaveLength(2)
  })
})
