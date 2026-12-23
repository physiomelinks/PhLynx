import { describe, expect, it } from 'vitest'

import { addZone, dockCompartment } from '../../../../../src/services/bioView/pieces/edits.js'
import { validatePieces } from '../../../../../src/services/bioView/pieces/model.js'
import { parseSpanPath, spanPath, topologyOf } from '../../../../../src/services/bioView/pieces/topology.js'
import { template, valid } from '../../../helpers/pieces.js'

const CARDIOMYOCYTE = template('cardiomyocyte')
const ROD = template('rod-photoreceptor')
const CHEMICAL_SYNAPSE = template('chemical-synapse')
const TWO_CELL_EPITHELIUM = template('two-cell-epithelium')

/** The validated pieces' topology; fails the test on any error. */
function topology(raw) {
  return topologyOf(valid(raw))
}

/** Each site's role and neighbours, as 'path relation' strings, sorted: the shape siteNeighbours was checked in. */
const table = (raw) => {
  const t = topology(raw)
  return Object.fromEntries(
    t.sites.map(({ path, role }) => [
      path,
      [
        role,
        ...t
          .neighbours(path)
          .map((n) => `${n.path} ${n.relation}`)
          .sort(),
      ],
    ]),
  )
}

// Each table is a built-in template's siteNeighbours.
describe('neighbours of the built-in templates’ sites', () => {
  it('joins a cardiomyocyte’s fold to the cleft inside it, the cleft to the cytosol, and the SR’s sides to the cleft and cytosol', () => {
    expect(table(CARDIOMYOCYTE)).toEqual({
      myocyte: [
        'cytosol',
        'cleft within',
        'mitochondria process',
        'myofilaments process',
        'sarcolemma membrane',
        'sarcolemma.surface protein',
        'sr-membrane.network protein',
      ],
      sarcolemma: ['membrane', 'myocyte inside', 'sarcolemma.surface protein', 't-tubule protein'],
      'sarcolemma.surface': [
        'membraneProtein',
        'extracellular outside',
        'myocyte inside',
        'sarcolemma membrane',
      ],
      't-tubule': [
        'membraneProtein',
        'cleft inside',
        'extracellular outside',
        'sarcolemma membrane',
      ],
      myofilaments: ['cytosolic', 'myocyte inside'],
      mitochondria: ['cytosolic', 'myocyte inside'],
      sr: ['cytosol', 'sr-membrane membrane', 'sr-membrane.junctional protein', 'sr-membrane.network protein'],
      'sr-membrane': ['membrane', 'sr inside', 'sr-membrane.junctional protein', 'sr-membrane.network protein'],
      'sr-membrane.junctional': ['membraneProtein', 'cleft outside', 'sr inside', 'sr-membrane membrane'],
      'sr-membrane.network': ['membraneProtein', 'myocyte outside', 'sr inside', 'sr-membrane membrane'],
      extracellular: ['region', 'sarcolemma.surface protein', 't-tubule protein'],
      cleft: ['region', 'myocyte around', 'sr-membrane.junctional protein', 't-tubule protein'],
    })
  })

  it('joins a rod’s two segments by its cilium, each meeting its own stretches of membrane', () => {
    expect(table(ROD)).toEqual({
      'outer-segment': [
        'region',
        'cilium downstream',
        'plasma-membrane membrane',
        'plasma-membrane.os-lower protein',
        'plasma-membrane.os-tip protein',
        'plasma-membrane.os-upper protein',
      ],
      'inner-segment': [
        'region',
        'cilium upstream',
        'plasma-membrane membrane',
        'plasma-membrane.is-lower protein',
        'plasma-membrane.is-upper protein',
        'plasma-membrane.terminal protein',
      ],
      // With no bulk, the membrane still meets each segment it encloses.
      'plasma-membrane': [
        'membrane',
        'inner-segment inside',
        'outer-segment inside',
        'plasma-membrane.is-lower protein',
        'plasma-membrane.is-upper protein',
        'plasma-membrane.os-lower protein',
        'plasma-membrane.os-tip protein',
        'plasma-membrane.os-upper protein',
        'plasma-membrane.terminal protein',
      ],
      'plasma-membrane.os-upper': [
        'membraneProtein',
        'extracellular outside',
        'outer-segment inside',
        'plasma-membrane membrane',
      ],
      'plasma-membrane.is-upper': [
        'membraneProtein',
        'extracellular outside',
        'inner-segment inside',
        'plasma-membrane membrane',
      ],
      'plasma-membrane.terminal': [
        'membraneProtein',
        'extracellular outside',
        'inner-segment inside',
        'plasma-membrane membrane',
      ],
      'plasma-membrane.os-lower': [
        'membraneProtein',
        'extracellular outside',
        'outer-segment inside',
        'plasma-membrane membrane',
      ],
      'plasma-membrane.is-lower': [
        'membraneProtein',
        'extracellular outside',
        'inner-segment inside',
        'plasma-membrane membrane',
      ],
      'plasma-membrane.os-tip': [
        'membraneProtein',
        'extracellular outside',
        'outer-segment inside',
        'plasma-membrane membrane',
      ],
      cilium: ['cytosolic', 'inner-segment downstream', 'outer-segment upstream'],
      extracellular: [
        'region',
        'plasma-membrane.is-lower protein',
        'plasma-membrane.is-upper protein',
        'plasma-membrane.os-lower protein',
        'plasma-membrane.os-tip protein',
        'plasma-membrane.os-upper protein',
        'plasma-membrane.terminal protein',
      ],
    })
  })

  it('puts a synaptic cleft outside both the active zone and the postsynaptic density', () => {
    expect(table(CHEMICAL_SYNAPSE)).toEqual({
      pre: [
        'cytosol',
        'pre-membrane membrane',
        'pre-membrane.active-zone protein',
        'pre-membrane.perisynaptic protein',
        'vesicle-cycle process',
      ],
      'pre-membrane': [
        'membrane',
        'pre inside',
        'pre-membrane.active-zone protein',
        'pre-membrane.perisynaptic protein',
      ],
      'pre-membrane.perisynaptic': ['membraneProtein', 'ecs outside', 'pre inside', 'pre-membrane membrane'],
      'pre-membrane.active-zone': ['membraneProtein', 'cleft outside', 'pre inside', 'pre-membrane membrane'],
      'vesicle-cycle': ['cytosolic', 'pre inside'],
      post: ['cytosol', 'ca-signalling process', 'post-membrane membrane', 'post-membrane.psd protein'],
      'post-membrane': ['membrane', 'post inside', 'post-membrane.psd protein'],
      'post-membrane.psd': ['membraneProtein', 'cleft outside', 'post inside', 'post-membrane membrane'],
      'ca-signalling': ['cytosolic', 'post inside'],
      cleft: ['region', 'post-membrane.psd protein', 'pre-membrane.active-zone protein'],
      ecs: ['region', 'pre-membrane.perisynaptic protein'],
    })
  })

  it('shares the apical, basolateral and paracellular fluids between two epithelial cells', () => {
    const t = table(TWO_CELL_EPITHELIUM)
    expect(t['a-membrane.lateral-left']).toEqual(['membraneProtein', 'a inside', 'a-membrane membrane'])
    expect(t['a-membrane.lateral-right']).toEqual([
      'membraneProtein',
      'a inside',
      'a-membrane membrane',
      'paracellular outside',
    ])
    expect(t['b-membrane.lateral-left']).toEqual([
      'membraneProtein',
      'b inside',
      'b-membrane membrane',
      'paracellular outside',
    ])
    expect(t['apical-fluid']).toEqual(['region', 'a-membrane.apical protein', 'b-membrane.apical protein'])
    expect(t['basolateral-fluid']).toEqual([
      'region',
      'a-membrane.basolateral protein',
      'b-membrane.basolateral protein',
    ])
    expect(t.paracellular).toEqual(['region', 'a-membrane.lateral-right protein', 'b-membrane.lateral-left protein'])
    expect(t.a).toEqual([
      'cytosol',
      'a-membrane membrane',
      'a-membrane.apical protein',
      'a-membrane.basolateral protein',
      'a-membrane.lateral-left protein',
      'a-membrane.lateral-right protein',
    ])
  })
})

describe('microdomains', () => {
  it('joins a microdomain to the inside it lies open to, and an organelle’s lumen to nothing across its membrane', () => {
    const { pieces, id } = dockCompartment(valid(CARDIOMYOCYTE), {
      membrane: 'sarcolemma',
      side: 'bottom',
      face: 'inside',
      from: 0.2,
      to: 0.4,
    })
    const t = topologyOf(valid(pieces))
    expect(t.microdomainHostOf(id)).toBe('myocyte')
    expect(t.neighbours(id)).toContainEqual({
      path: 'myocyte',
      relation: 'around',
      context: { kind: 'compartment', membrane: 'sarcolemma' },
    })
    expect(t.neighbours('myocyte')).toContainEqual(expect.objectContaining({ path: id, relation: 'within' }))
    expect(t.microdomainHostOf('sr')).toBeNull()
    expect(t.microdomainHostOf('myocyte')).toBeNull()
    expect(t.microdomainHostOf('extracellular')).toBeNull()
  })

  it('joins a stretch of membrane against a microdomain to the microdomain inside, not the cytosol past it', () => {
    const { pieces, id } = dockCompartment(valid(CARDIOMYOCYTE), {
      membrane: 'sarcolemma',
      side: 'bottom',
      face: 'inside',
      from: 0.2,
      to: 0.4,
    })
    const t = topologyOf(valid(pieces))
    const span = t.spansOf('sarcolemma').find((each) => t.insideOf(each.path) === id)
    expect(span).toBeDefined()
    expect(
      t
        .neighbours(span.path)
        .map((n) => `${n.path} ${n.relation}`)
        .sort(),
    ).toEqual([`${id} inside`, 'sarcolemma membrane'])
  })
})

describe('state zones', () => {
  /** The topology with a zone added in a compartment, and the zone's id. */
  const withZone = (pieces, compartment, holds) => {
    const added = addZone(valid(pieces), compartment, holds)
    return { t: topologyOf(valid(added.pieces)), id: added.id }
  }
  /** Every stretch of membrane and fold, by its path. */
  const wallsOf = (t) => t.sites.filter((site) => site.role === 'membraneProtein').map((site) => site.path)
  const named = (t, id) =>
    t
      .neighbours(id)
      .map((n) => `${n.path} ${n.relation}`)
      .sort()

  it('joins a state zone to the proteins its compartment meets, inside and out; a flux zone to its compartment alone', () => {
    const { t, id } = withZone(CARDIOMYOCYTE, 'myocyte', 'state')
    const inner = wallsOf(t).filter((path) => t.insideOf(path) === 'myocyte')
    const outer = wallsOf(t).filter((path) => t.outsideOf(path).includes('myocyte'))
    // The sarcolemma's own stretches, not the T-tubule's walls, which meet the cleft; and the SR's that face the cytosol.
    expect(inner).toContain('sarcolemma.surface')
    expect(inner).not.toContain('t-tubule')
    expect(outer.length).toBeGreaterThan(0)
    expect(named(t, id)).toEqual(
      [...inner.map((path) => `${path} protein`), ...outer.map((path) => `${path} outerProtein`), 'myocyte inside'].sort(),
    )
    // From each protein's side, the zone lies where its compartment does.
    for (const path of inner)
      expect(t.neighbours(path)).toContainEqual({
        path: id,
        relation: 'inside',
        context: { kind: 'zone', membrane: path.startsWith('sr-membrane') ? 'sr-membrane' : 'sarcolemma' },
      })
    for (const path of outer) expect(t.neighbours(path)).toContainEqual(expect.objectContaining({ path: id, relation: 'outside' }))

    const flux = withZone(CARDIOMYOCYTE, 'myocyte', 'flux')
    expect(named(flux.t, flux.id)).toEqual(['myocyte inside'])
  })

  it('joins a state zone in the fluid outside a cell to the outer faces of the cell’s membrane', () => {
    const { t, id } = withZone(CARDIOMYOCYTE, 'extracellular', 'state')
    const outer = wallsOf(t).filter((path) => t.outsideOf(path).includes('extracellular'))
    expect(outer).toContain('sarcolemma.surface')
    expect(named(t, id)).toEqual([...outer.map((path) => `${path} outerProtein`), 'extracellular inside'].sort())
  })

  it('joins a state zone in a microdomain to the stretch it is docked to, which the bulk’s state zone does not meet', () => {
    const docked = dockCompartment(valid(CARDIOMYOCYTE), {
      membrane: 'sarcolemma',
      side: 'bottom',
      face: 'inside',
      from: 0.2,
      to: 0.4,
    })
    const inMicrodomain = addZone(valid(docked.pieces), docked.id, 'state')
    const both = addZone(valid(inMicrodomain.pieces), 'myocyte', 'state')
    const t = topologyOf(valid(both.pieces))
    const span = t.spansOf('sarcolemma').find((each) => t.insideOf(each.path) === docked.id).path
    expect(named(t, inMicrodomain.id)).toEqual([`${docked.id} inside`, `${span} protein`])
    expect(named(t, both.id)).not.toContain(`${span} protein`)
    expect(named(t, both.id)).toContain('sarcolemma.surface protein')
  })

  it.each([['rod', ROD], ['neuron', template('neuron')]])(
    'never joins a %s’s tubes, which hold process modules too, to the proteins of what they join',
    (_, pieces) => {
      const t = topology(pieces)
      const tubes = valid(pieces).filter((piece) => piece.kind === 'tube')
      expect(tubes.length).toBeGreaterThan(0)
      for (const tube of tubes) {
        expect(t.sites.find((site) => site.path === tube.id).role).toBe('cytosolic')
        const relations = t.neighbours(tube.id).map((n) => n.relation)
        expect(relations).not.toContain('protein')
        expect(relations).not.toContain('outerProtein')
      }
    },
  )
})

describe('neighbour context', () => {
  it('names the membrane a protein meets its spaces across, and each kind of piece', () => {
    const near = topology(CARDIOMYOCYTE).neighbours('sr-membrane.network')
    expect(near).toContainEqual({
      path: 'myocyte',
      relation: 'outside',
      context: { kind: 'compartment', membrane: 'sr-membrane' },
    })
    expect(near).toContainEqual({
      path: 'sr-membrane',
      relation: 'membrane',
      context: { kind: 'membrane', membrane: 'sr-membrane' },
    })
    expect(topology(CARDIOMYOCYTE).neighbours('cleft')).toContainEqual({
      path: 't-tubule',
      relation: 'protein',
      context: { kind: 'fold', membrane: 'sarcolemma' },
    })
  })

  it('gives a tube’s flux, and which end each compartment is', () => {
    const t = topology(ROD)
    expect(t.neighbours('cilium')).toEqual([
      {
        path: 'outer-segment',
        relation: 'upstream',
        context: { kind: 'compartment', flux: 'bridge', end: 0 },
      },
      {
        path: 'inner-segment',
        relation: 'downstream',
        context: { kind: 'compartment', flux: 'bridge', end: 1 },
      },
    ])
    expect(t.neighbours('inner-segment')).toContainEqual({
      path: 'cilium',
      relation: 'upstream',
      context: { kind: 'tube', flux: 'bridge', end: 1 },
    })
  })

  it('leaves out sites switched off', () => {
    const t = topology(CARDIOMYOCYTE)
    expect(t.sites.map((site) => site.path)).not.toContain('sarcolemma.left')
    expect(t.neighbours('sarcolemma.left')).toEqual([])
  })
})

describe('relative sides', () => {
  it('puts an organelle’s outside in the compartment it stands in, unless a compartment is docked there', () => {
    const t = topology(CARDIOMYOCYTE)
    expect(t.insideOf('sr-membrane.network')).toBe('sr')
    expect(t.outsideOf('sr-membrane.network')).toEqual(['myocyte'])
    expect(t.outsideOf('sr-membrane.junctional')).toEqual(['cleft'])
  })

  it('finds what a stretch of membrane meets from its middle', () => {
    const t = topology(ROD)
    expect(t.insideOf('plasma-membrane.os-upper')).toBe('outer-segment')
    expect(t.insideOf('plasma-membrane.is-upper')).toBe('inner-segment')
    expect(t.outsideOf('plasma-membrane.terminal')).toEqual(['extracellular'])
    expect(t.bulkOf('plasma-membrane')).toBeNull()
  })

  it('gives a fold the lumen outside the side it dips in from, or the compartment docked into it', () => {
    expect(topology(CARDIOMYOCYTE).foldLumen('t-tubule')).toEqual(['extracellular'])
    const withLumen = [
      ...CARDIOMYOCYTE,
      {
        id: 'tt-lumen',
        kind: 'compartment',
        label: 'T-tubule lumen',
        docks: [{ on: 't-tubule', face: 'outside' }],
      },
    ]
    const t = topology(withLumen)
    expect(t.foldLumen('t-tubule')).toEqual(['tt-lumen'])
    // The rest of the top side still meets the extracellular space.
    expect(t.outsideOf('sarcolemma.surface')).toEqual(['extracellular'])
  })

  it('lets a fold’s lumen stand in the fluid out from the side it dips in from, or where its membrane stands', () => {
    const lumen = (parent) => ({
      id: 'tt-lumen',
      kind: 'compartment',
      label: 'T-tubule lumen',
      ...(parent && { parent }),
      docks: [{ on: 't-tubule', face: 'outside' }],
    })
    expect(topology([...CARDIOMYOCYTE, lumen('extracellular')]).foldLumen('t-tubule')).toEqual(['tt-lumen'])
    expect(topology([...CARDIOMYOCYTE, lumen()]).foldLumen('t-tubule')).toEqual(['tt-lumen'])
    expect(validatePieces([...CARDIOMYOCYTE, lumen('myocyte')]).errors).toEqual([
      'Compartment "tt-lumen" docks to the outside of fold "t-tubule" but does not stand beside it.',
    ])
    // A fluid out from another side of the cell is not out from the fold.
    const aside = CARDIOMYOCYTE.map((piece) =>
      piece.id === 'extracellular' ? { ...piece, docks: [{ ...piece.docks[0], side: 'bottom' }] } : piece,
    )
    expect(validatePieces([...aside, lumen('extracellular')]).errors).toHaveLength(1)
  })

  it('gives a stretch of membrane with no compartment docked inside the membrane’s bulk', () => {
    const t = topology(CARDIOMYOCYTE)
    expect(t.bulkOf('sarcolemma')).toBe('myocyte')
    expect(t.insideOf('sarcolemma.surface')).toBe('myocyte')
    expect(t.enclosureOf('sr')).toBe('sr-membrane')
    expect(t.enclosureOf('cleft')).toBeNull()
  })

  it('counts the membranes round a site', () => {
    const t = topology(CARDIOMYOCYTE)
    expect(t.depthOf('extracellular')).toBe(0)
    expect(t.depthOf('sarcolemma')).toBe(0)
    expect(t.depthOf('myocyte')).toBe(1)
    expect(t.depthOf('cleft')).toBe(1)
    expect(t.depthOf('sr-membrane.network')).toBe(1)
    expect(t.depthOf('sr')).toBe(2)
    expect(t.depthOf('mitochondria')).toBe(1)
    expect(t.depthOf('nothing')).toBeNull()
  })

  it('tells what a nested organelle’s membranes meet, any number deep', () => {
    // A mitochondrion: the outer membrane encloses the intermembrane space, in which the inner membrane encloses the matrix.
    const t = topology([
      { id: 'cytosol', kind: 'compartment', label: 'Cytosol' },
      {
        id: 'plasma',
        kind: 'membrane',
        label: 'Plasma membrane',
        encloses: ['cytosol'],
      },
      {
        id: 'ims',
        kind: 'compartment',
        label: 'Intermembrane space',
        parent: 'cytosol',
      },
      {
        id: 'outer',
        kind: 'membrane',
        label: 'Outer membrane',
        parent: 'cytosol',
        encloses: ['ims'],
      },
      { id: 'matrix', kind: 'compartment', label: 'Matrix', parent: 'ims' },
      {
        id: 'inner',
        kind: 'membrane',
        label: 'Inner membrane',
        parent: 'ims',
        encloses: ['matrix'],
      },
    ])
    expect(t.insideOf('inner.top')).toBe('matrix')
    expect(t.outsideOf('inner.top')).toEqual(['ims'])
    expect(t.insideOf('outer.left')).toBe('ims')
    expect(t.outsideOf('outer.left')).toEqual(['cytosol'])
    expect(t.depthOf('matrix')).toBe(3)
  })
})

describe('tubeGroupOf', () => {
  const pieces = [
    { id: 'a', kind: 'compartment', label: 'A' },
    { id: 'b', kind: 'compartment', label: 'B' },
    { id: 'c', kind: 'compartment', label: 'C' },
    { id: 'd', kind: 'compartment', label: 'D' },
    { id: 'e', kind: 'compartment', label: 'E', parent: 'd' },
    { id: 'f', kind: 'compartment', label: 'F' },
    { id: 'f-membrane', kind: 'membrane', label: 'Membrane', encloses: ['f'] },
    { id: 'ab', kind: 'tube', label: 'A to B', ends: ['a', 'b'] },
    { id: 'cb', kind: 'tube', label: 'C to B', ends: ['c', 'b'] },
    { id: 'ce', kind: 'tube', label: 'C to E', ends: ['c', 'e'] },
    { id: 'cf', kind: 'tube', label: 'C to F', ends: ['c', 'f'] },
  ]

  it('takes every compartment joined by tubes that stands in the same place and is enclosed by no membrane', () => {
    const t = topology(pieces)
    // E stands in D, and F is enclosed already.
    expect(t.tubeGroupOf('a')).toEqual(['a', 'b', 'c'])
    expect(t.tubeGroupOf('c')).toEqual(['a', 'b', 'c'])
    expect(t.tubeGroupOf('d')).toEqual(['d'])
  })

  it('takes nothing round a compartment enclosed already, or what is not a compartment', () => {
    const t = topology(pieces)
    expect(t.tubeGroupOf('f')).toEqual([])
    expect(t.tubeGroupOf('ab')).toEqual([])
  })
})

describe('junctionNeighbours and junctionGroupOf', () => {
  const cell = (id, parent) => [
    { id, kind: 'compartment', label: id.toUpperCase(), ...(parent && { parent }) },
    { id: `${id}m`, kind: 'membrane', label: `${id.toUpperCase()}M`, encloses: [id], ...(parent && { parent }) },
  ]
  const pieces = [
    ...cell('a'),
    ...cell('b'),
    ...cell('c'),
    ...cell('d'),
    ...cell('e'),
    { id: 'ab', kind: 'tube', label: 'AB', ends: ['a', 'b'], flux: 'junction' },
    { id: 'cb', kind: 'tube', label: 'CB', ends: ['c', 'b'], flux: 'junction' },
    { id: 'cd', kind: 'tube', label: 'CD', ends: ['c', 'd'], flux: 'bridge' },
    { id: 'de', kind: 'tube', label: 'DE', ends: ['d', 'e'], flux: 'junction' },
  ]

  it('follows gap junctions only, through other cells', () => {
    const t = topology(pieces)
    expect(t.junctionNeighbours('bm')).toEqual(['am', 'cm'])
    expect(t.junctionGroupOf('am')).toEqual(['am', 'bm', 'cm'])
    expect(t.junctionGroupOf('cm')).toEqual(['cm', 'bm', 'am'])
    expect(t.junctionGroupOf('dm')).toEqual(['dm', 'em'])
  })

  it('is empty for what is not a membrane', () => {
    const t = topology(pieces)
    expect(t.junctionGroupOf('a')).toEqual([])
    expect(t.junctionNeighbours('ab')).toEqual([])
  })

  it('runs a tube from each cell at its ends and its membrane, as an axon carries the potential on', () => {
    expect(table(pieces).cd).toEqual(['cytosolic', 'c upstream', 'cm upstream', 'd downstream', 'dm downstream'])
    expect(table(pieces).cm).toContain('cd downstream')
    expect(table(pieces).dm).toContain('cd upstream')
  })
})

describe('necks', () => {
  const withDocks = (outer, inner) =>
    ROD.map((piece) => {
      if (piece.id === 'outer-segment') return { ...piece, docks: outer }
      if (piece.id === 'inner-segment') return { ...piece, docks: inner }
      return piece
    })
  const dock = (side, stretch = {}) => ({ on: 'plasma-membrane', side, face: 'inside', ...stretch })

  it('pinches a rod’s membrane where its cilium joins its segments, half way along its top and bottom', () => {
    expect(topology(ROD).necks).toEqual([
      { tube: 'cilium', membrane: 'plasma-membrane', sides: ['top', 'bottom'], at: 0.5 },
    ])
  })

  it('pinches a membrane split across its left and right, one segment above the other', () => {
    const stacked = withDocks(
      [dock('left', { to: 0.4 }), dock('right', { to: 0.4 }), dock('top')],
      [dock('left', { from: 0.4 }), dock('right', { from: 0.4 }), dock('bottom')],
    ).map((piece) =>
      piece.id === 'plasma-membrane'
        ? {
            ...piece,
            sides: {
              left: [
                { id: 'l1', label: 'L1', to: 0.4 },
                { id: 'l2', label: 'L2' },
              ],
              right: [
                { id: 'r1', label: 'R1', to: 0.4 },
                { id: 'r2', label: 'R2' },
              ],
              top: [{ id: 't', label: 'T' }],
              bottom: [{ id: 'b', label: 'B' }],
            },
          }
        : piece,
    )
    expect(topology(stacked).necks).toEqual([
      { tube: 'cilium', membrane: 'plasma-membrane', sides: ['left', 'right'], at: 0.4 },
    ])
  })

  it('makes none where a fold dips in from one of the sides', () => {
    const folded = [...ROD, { id: 'f', kind: 'fold', label: 'F', membrane: 'plasma-membrane', side: 'top', at: 0.25 }]
    expect(topology(folded).necks).toEqual([])
  })

  it('makes none where the two sides split at different points', () => {
    const unequal = withDocks(
      [dock('top', { to: 0.5 }), dock('bottom', { to: 0.6 }), dock('left')],
      [dock('top', { from: 0.5 }), dock('bottom', { from: 0.6 }), dock('right')],
    )
    expect(topology(unequal).necks).toEqual([])
  })

  it('makes none for a tube that is not a bridge', () => {
    const diffusing = ROD.map((piece) => (piece.id === 'cilium' ? { ...piece, flux: 'diffusion' } : piece))
    expect(topology(diffusing).necks).toEqual([])
  })

  it('makes one neck at a point along a membrane, the first bridge’s', () => {
    const twice = [
      ...ROD,
      { id: 'second', kind: 'tube', label: 'Second', ends: ['inner-segment', 'outer-segment'], flux: 'bridge' },
    ]
    expect(topology(twice).necks.map((neck) => neck.tube)).toEqual(['cilium'])
  })

  it('says what lies outside a side at a point along it', () => {
    expect(topology(ROD).outsideAtSide('plasma-membrane', 'top', 0.5)).toEqual(['extracellular'])
    expect(topology(ROD).outsideAtSide('cilium', 'top', 0.5)).toEqual([])
  })
})

describe('span paths', () => {
  it('reads back what spanPath writes, and the path of a piece itself', () => {
    expect(parseSpanPath(spanPath('pm', 'apical'))).toEqual({ id: 'pm', span: 'apical' })
    expect(parseSpanPath('pm')).toEqual({ id: 'pm', span: undefined })
  })
})
