import { Position } from '@vue-flow/core'
import { describe, expect, it } from 'vitest'

import {
  DEPENDENCE_END,
  TOKEN,
  arrangeRow,
  arrowHead,
  ARROW_SPACING,
  legArrows,
  legStart,
  arrowOffset,
  chipOrder,
  driftSpecies,
  offsetWay,
  obstaclesOf,
  placeSpeciesTokens,
  placeTokens,
  routeSpecies,
  spreadAlong,
  tokenWidth,
} from '../../../../src/services/bioView/speciesLayout.js'
import { CELL_INSET, proteinBoxes } from '../../../../src/services/bioView/nameLayout.js'
import { epithelialCell, hits, labelOf, layout, protein } from './speciesFixtures.js'

/** Places the network's tokens, then routes its paths and dependences between them, as useBioNodes does. */
function layoutSpecies(network, layout, { facesOf, arrowsOf, flowOf, labelOf, orderOf } = {}) {
  const tokens = placeSpeciesTokens(network, layout, { labelOf, orderOf })
  return { tokens, ...routeSpecies(network, layout, tokens, { facesOf, arrowsOf, flowOf }) }
}

const token = (species, label) => ({ species, label })
// The species network over `layout`: Na⁺ carried by the porter from the lumen into the cell.
const network = {
  compartments: new Map([
    ['lumen', [token('Na', 'Na⁺')]],
    ['cell', [token('Na', 'Na⁺'), token('K', 'K⁺')]],
  ]),
  links: [
    { protein: 'porter', compartment: 'lumen', species: 'Na', side: 'outside' },
    { protein: 'porter', compartment: 'cell', species: 'Na', side: 'inside' },
  ],
  paths: [{ protein: 'porter', species: 'Na', label: 'Na⁺', outside: 'lumen', inside: 'cell' }],
}

describe('spreading tokens along a line', () => {
  it('keeps them where they want to be when they don’t overlap', () => {
    expect(
      spreadAlong(
        [
          { want: 0, size: 10 },
          { want: 100, size: 10 },
        ],
        8,
        [-1000, 1000],
      ),
    ).toEqual([0, 100])
  })

  it('pushes overlapping ones apart, about where they wanted to be', () => {
    const [a, b] = spreadAlong(
      [
        { want: 50, size: 40 },
        { want: 50, size: 40 },
      ],
      8,
      [-1000, 1000],
    )
    expect(b - a).toBe(48)
    expect((a + b) / 2).toBe(50)
  })

  it('keeps a run within its bounds when it fits', () => {
    const centres = spreadAlong(
      [
        { want: 0, size: 40 },
        { want: 0, size: 40 },
      ],
      8,
      [0, 200],
    )
    expect(Math.min(...centres) - 20).toBeGreaterThanOrEqual(0)
  })
})

describe('where species mode draws its network', () => {
  it('puts a region’s tokens towards its edge away from the cell, under the protein they are coupled to', () => {
    const { tokens } = layoutSpecies(network, layout)
    const lumen = tokens.find((t) => t.nodeId === 'lumen')
    expect(lumen).toMatchObject({ key: 'lumen::Na', label: 'Na⁺', x: 300, height: TOKEN.height })
    expect(lumen.width).toBe(tokenWidth('Na⁺'))
    expect(lumen.y).toBeLessThan(60 + 70)
  })

  it('puts a cell’s tokens in a row across it, apart', () => {
    const { tokens } = layoutSpecies(network, layout)
    const [na, k] = ['Na', 'K'].map((species) => tokens.find((t) => t.nodeId === 'cell' && t.species === species))
    expect(na.y).toBe(k.y)
    expect(na.y).toBeGreaterThan(200)
    expect(Math.abs(na.x - k.x)).toBeGreaterThanOrEqual((na.width + k.width) / 2)
  })

  it('moves a cell’s row towards where its links end, clear of the protein there', () => {
    const { tokens } = layoutSpecies(network, layout)
    const inCell = tokens.filter((t) => t.nodeId === 'cell')
    expect(new Set(inCell.map((t) => t.y)).size).toBe(1)
    // Nearer the porter in its top membrane than the middle of the cell (400), and below its inner face (224).
    expect(inCell[0].y).toBeLessThan(300)
    expect(inCell[0].y - TOKEN.height / 2).toBeGreaterThan(224)
  })

  it('runs a path from the outside token to the protein’s outer face, and from its inner face to the inside token', () => {
    const { paths } = layoutSpecies(network, layout)
    expect(paths).toHaveLength(1)
    const [path] = paths
    expect(path.direction).toBeNull()
    // The cartoon is 48 high, so its outer face is at y 176 and its inner one at 224.
    expect(path.legs.outside).toMatch(/176$/)
    expect(path.legs.inside).toMatch(/^M300,224 /)
  })

  it('points the legs the way the species went, and widens the largest flow', () => {
    const paths = layoutSpecies(network, layout, { flowOf: () => ({ direction: 'out', size: 2 }) }).paths
    expect(paths[0].direction).toBe('out')
    expect(paths[0].width).toBe(5)
    // Going out: from the inner face's token to the face, and from the outer face to its token.
    expect(paths[0].legs.inside).toMatch(/^M\S+ C/)
    expect(paths[0].legs.outside).toMatch(/^M300,176 /)
  })

  it('sizes the arrowheads to the width, and runs each leg right to its end', () => {
    const placed = layoutSpecies(network, layout, { flowOf: () => ({ direction: 'out', size: 2 }) })
    const [moving] = placed.paths
    expect(moving.head).toBe(arrowHead(5))
    expect(arrowHead(5)).toBeGreaterThan(arrowHead(1.5))
    expect(arrowHead(1.5)).toBeGreaterThan(2 * 1.5)
    // The inside leg comes up to the inner face at y 224, heading straight on.
    const end = (d) =>
      d
        .match(/(-?[\d.]+),(-?[\d.]+)$/)
        .slice(1)
        .map(Number)
    const control = (d) =>
      d
        .match(/ (-?[\d.]+),(-?[\d.]+) -?[\d.]+,-?[\d.]+$/)
        .slice(1)
        .map(Number)
    expect(end(moving.legs.inside)).toEqual([300, 224])
    expect(control(moving.legs.inside)[0]).toBe(300)
    expect(control(moving.legs.inside)[1]).toBeGreaterThan(224)
    // The outside leg reaches the lumen's token.
    const lumen = placed.tokens.find((t) => t.nodeId === 'lumen')
    const [x, y] = end(moving.legs.outside)
    expect(x).toBe(lumen.x)
    expect(y).toBeCloseTo(lumen.y + lumen.height / 2, 1)
    // Without a direction there is no head, and the legs reach the faces.
    const [still] = layoutSpecies(network, layout).paths
    expect(still.head).toBe(0)
    expect(end(still.legs.outside)).toEqual([300, 176])
  })

  it('spaces the arrowheads along a leg evenly, about ARROW_SPACING apart', () => {
    expect(legArrows('M0,0 C0,50 0,100 0,150')).toMatchObject({ count: 2, gap: 75 })
    expect(legArrows('M0,0 C0,10 0,20 0,30')).toMatchObject({ count: 1, gap: 30 })
    expect(legArrows('M0,0 C0,0 0,0 0,0').count).toBe(0)
    expect(legArrows('nonsense').count).toBe(0)
    expect(legArrows('M0,0 C0,100 0,200 0,320').count).toBe(320 / ARROW_SPACING)
  })

  it('runs the arrowheads on a track carried a head past the end of the leg, where they hide', () => {
    const d = 'M0,0 C0,50 100,100 100,150'
    expect(legArrows(d).track).toBe(d)
    const { track, count, gap } = legArrows(d, 10)
    // On from the end the way the curve comes in; the start is the leg's own.
    expect(track).toBe('M0,0 C0,50 100,100 100,150 L100,160')
    expect(count * gap).toBeCloseTo(legArrows(d).count * legArrows(d).gap + 10, 5)
  })

  it('attaches each species’ path under its own arrow on the cartoon, in the order the arrows show', () => {
    const both = {
      ...network,
      compartments: new Map([
        ['lumen', [token('Na', 'Na⁺'), token('Glc', 'glucose')]],
        ['cell', [token('Na', 'Na⁺'), token('Glc', 'glucose')]],
      ]),
      paths: ['Na', 'Glc'].map((species) => ({
        protein: 'porter',
        species,
        label: species,
        outside: 'lumen',
        inside: 'cell',
      })),
    }
    const arrows = { species: ['Glc', 'Na'], room: { left: 18, right: 46 } }
    const start = (d) =>
      d
        .match(/^M(-?[\d.]+),(-?[\d.]+)/)
        .slice(1)
        .map(Number)
    const end = (d) =>
      d
        .match(/(-?[\d.]+),(-?[\d.]+)$/)
        .slice(1)
        .map(Number)
    const legsOf = (place) => {
      const { paths } = layoutSpecies(both, new Map([...layout, ['porter', { ...layout.get('porter'), ...place }]]), {
        arrowsOf: (id) => (id === 'porter' ? arrows : undefined),
      })
      return Object.fromEntries(paths.map((path) => [path.species, path.legs]))
    }
    // Upright: glucose under the left arrow, 14 left of the middle, Na⁺ under the right one, on both faces.
    const upright = legsOf({})
    expect(end(upright.Glc.outside)).toEqual([286, 176])
    expect(end(upright.Na.outside)).toEqual([314, 176])
    expect(start(upright.Glc.inside)).toEqual([286, 224])
    expect(start(upright.Na.inside)).toEqual([314, 224])
    // Upside down in a bottom membrane, the cartoon shows them the other way round, and so do the paths.
    const turned = legsOf({ y: 600, outward: Position.Bottom })
    expect(end(turned.Glc.outside)[0]).toBe(314)
    expect(end(turned.Na.outside)[0]).toBe(286)
  })

  it('attaches a species with no arrow, or a protein’s only one, at the middle of its face', () => {
    expect(arrowOffset(undefined, 'Na')).toBe(0)
    expect(arrowOffset({ species: ['K'] }, 'Na')).toBe(0)
    expect(arrowOffset({ species: ['Na'], room: { left: 18, right: 46 } }, 'Na')).toBe(0)
    expect(arrowOffset({ species: ['Na', 'K', 'Cl'], room: { left: 18, right: 46 } }, 'Cl')).toBe(14)
  })

  it('draws a dependence from its token to the protein’s face on its side, ending in an open circle there', () => {
    const reads = {
      ...network,
      compartments: new Map([
        ['lumen', [token('Na', 'Na⁺')]],
        ['cell', [token('ATP', 'ATP'), token('ADP', 'ADP')]],
      ]),
      paths: [],
      dependences: [
        { protein: 'porter', compartment: 'lumen', species: 'Na', side: 'outside' },
        { protein: 'porter', compartment: 'cell', species: 'ATP', side: 'inside' },
        { protein: 'porter', compartment: 'cell', species: 'ADP', side: null },
        { protein: 'porter', compartment: 'nowhere', species: 'Na', side: 'outside' },
      ],
    }
    const { dependences, tokens } = layoutSpecies(reads, layout)
    expect(dependences.map((d) => d.key)).toEqual(['porter::Na::lumen', 'porter::ATP::cell', 'porter::ADP::cell'])
    const [na, atp, adp] = dependences
    // The lumen's: from its token down to the outer face at y 176, stopping at the circle just outside it.
    const lumen = tokens.find((t) => t.nodeId === 'lumen')
    expect(na.d).toMatch(new RegExp(`^M${lumen.x},${lumen.y + lumen.height / 2} `))
    expect(na.d).toMatch(new RegExp(`300,${176 - 2 * DEPENDENCE_END}$`))
    expect(na.end).toEqual({ x: 300, y: 176 - DEPENDENCE_END, r: DEPENDENCE_END })
    // The cell's two go to the inner face, spread across it in the order of their tokens, apart.
    for (const d of [atp, adp]) expect(d.end.y).toBe(224 + DEPENDENCE_END)
    const [atpToken, adpToken] = ['ATP', 'ADP'].map((s) => tokens.find((t) => t.species === s))
    expect(Math.sign(atp.end.x - adp.end.x)).toBe(Math.sign(atpToken.x - adpToken.x))
    expect(Math.abs(atp.end.x - adp.end.x)).toBe(28)
  })

  it('ends a dependence under its species’ arrow where the cartoon has one', () => {
    const reads = {
      ...network,
      paths: [],
      dependences: [{ protein: 'porter', compartment: 'lumen', species: 'Na', side: 'outside' }],
    }
    const arrowsOf = () => ({ species: ['K', 'Na'], room: { left: 18, right: 46 } })
    expect(layoutSpecies(reads, layout, { arrowsOf }).dependences[0].end.x).toBe(314)
  })

  it('runs a leg between a process card and each token it exchanges with, the way the species goes', () => {
    const inCell = new Map([...layout, ['works', { kind: 'cytosolic', cell: 'cell', x: 60, y: 260 }]])
    const exchanging = {
      ...network,
      paths: [],
      exchanges: [
        { process: 'works', compartment: 'cell', species: 'Na', variable: 'v', produces: -1 },
        { process: 'works', compartment: 'cell', species: 'K', variable: 'w', produces: 1 },
      ],
    }
    const flowOf = (exchange) => ({ direction: exchange.species === 'Na' ? 'in' : 'out', size: 1 })
    const { paths, tokens } = layoutSpecies(exchanging, inCell, { flowOf })
    expect(paths.map((path) => [path.protein, path.species, path.direction])).toEqual([
      ['works', 'Na', 'in'],
      ['works', 'K', 'out'],
    ])
    const start = (d) =>
      d
        .match(/^M([-\d.]+),([-\d.]+)/)
        .slice(1)
        .map(Number)
    const end = (d) =>
      d
        .match(/([-\d.]+),([-\d.]+)$/)
        .slice(1)
        .map(Number)
    const onCard = ([x, y]) => x >= 60 && x <= 240 && y >= 260 && y <= 332
    const [taken, given] = paths.map((path) => path.legs.process)
    // Taken in, the leg ends on the card; given out, it starts there. Each stops a head short of its end.
    expect(onCard(start(given))).toBe(true)
    expect(onCard(start(taken))).toBe(false)
    expect(paths.every((path) => path.head > 0)).toBe(true)
    // The two legs meet the card apart.
    expect(paths[0].ends.process.face.point).not.toEqual(paths[1].ends.process.face.point)

    // Moved with its cell, a leg is drawn again from its ends.
    const moved = driftSpecies({ tokens, paths, dependences: [] }, inCell, {
      moved: new Map([['cell', { x: 10, y: 0 }]]),
    })
    expect(start(moved.paths[1].legs.process)[0]).toBe(start(given)[0] + 10)
    // Without a run it is drawn still.
    expect(layoutSpecies(exchanging, inCell).paths.map((path) => path.direction)).toEqual([null, null])
  })

  it('runs a tube’s flows at its two ends as one leg along its way, each species in a lane of its own', () => {
    // Two regions joined by a tube whose way leaves the left one, runs down, and across into the right one.
    const way = [
      { x: 200, y: 100 },
      { x: 250, y: 100 },
      { x: 250, y: 300 },
      { x: 400, y: 300 },
    ]
    const piped = new Map([
      ['gut', { kind: 'region', rect: { x: 0, y: 0, width: 200, height: 200 } }],
      ['liver', { kind: 'region', rect: { x: 400, y: 200, width: 200, height: 200 } }],
      ['vein', { kind: 'card', x: 230, y: 180, link: 'piece:tube' }],
      ['piece:tube', { kind: 'link', points: way, rect: { x: 200, y: 100, width: 200, height: 200 } }],
    ])
    const exchange = (compartment, species, end) => ({ process: 'vein', compartment, species, variable: `f_${species}_${end}`, produces: 1, end })
    const flowing = {
      compartments: new Map([
        ['gut', [token('Na', 'Na⁺'), token('K', 'K⁺')]],
        ['liver', [token('Na', 'Na⁺'), token('K', 'K⁺')]],
      ]),
      links: [],
      paths: [],
      exchanges: [
        exchange('gut', 'Na', 'upstream'),
        exchange('liver', 'Na', 'downstream'),
        exchange('gut', 'K', 'upstream'),
        exchange('liver', 'K', 'downstream'),
      ],
    }
    // Na goes down the tube, into its downstream end; K back up it, into its upstream end.
    const flowOf = (e) => ({ direction: (e.species === 'Na') === (e.end === 'downstream') ? 'out' : 'in', size: 1 })
    const { paths, tokens } = layoutSpecies(flowing, piped, { flowOf })
    expect(paths.map((path) => [path.species, path.upstream, path.downstream, path.direction])).toEqual([
      ['Na', 'gut', 'liver', 'downstream'],
      ['K', 'gut', 'liver', 'upstream'],
    ])
    const at = (nodeId, species) => tokens.find((t) => t.nodeId === nodeId && t.species === species)
    const [na, k] = paths.map((path) => path.legs.way)
    // Each starts at the token it leaves, and passes along the way, its corners included, beside it.
    expect(na).toMatch(new RegExp(`^M${at('gut', 'Na').x + at('gut', 'Na').width / 2},`))
    expect(k).toMatch(new RegExp(`^M${at('liver', 'K').x - at('liver', 'K').width / 2},`))
    expect(na).toContain('L253,97 L253,297 L400,297')
    expect(k).toContain('L247,303 L247,103 L200,103')
    // Without a run, both are drawn still, down the tube.
    expect(layoutSpecies(flowing, piped).paths.map((path) => path.direction)).toEqual([null, null])
  })

  it('meets a tube’s module at its joint’s end on each compartment’s side, not its card’s faces', () => {
    // A diffusion from a cell into a microdomain inside it, drawn as a joint across the microdomain's right side.
    const zone = { x: 260, y: 120, width: 80, height: 60 }
    const way = [
      { x: 340, y: 150 },
      { x: 260, y: 150 },
    ]
    const joined = new Map([
      ['cell', { kind: 'cell', piece: 'pm', bulk: 'outer', rect: { x: 0, y: 0, width: 600, height: 400 } }],
      ['micro', { kind: 'region', piece: 'inner', rect: { x: 100, y: 100, width: 200, height: 100 } }],
      ['diff', { kind: 'card', joint: 'arrow', x: 210, y: 114, link: 'piece:t' }],
      ['piece:t', { kind: 'link', joint: 'arrow', rect: zone, zone, ends: ['outer', 'inner'], way }],
    ])
    const reads = {
      compartments: new Map([
        ['cell', [token('Na', 'Na⁺'), token('ATP', 'ATP')]],
        ['micro', [token('Na', 'Na⁺'), token('K', 'K⁺')]],
      ]),
      links: [],
      paths: [],
      exchanges: [
        { process: 'diff', compartment: 'cell', species: 'Na', variable: 'J_up', produces: 1, end: 'upstream' },
        { process: 'diff', compartment: 'micro', species: 'Na', variable: 'J_down', produces: 1, end: 'downstream' },
      ],
      dependences: [
        { protein: 'diff', compartment: 'cell', species: 'ATP' },
        { protein: 'diff', compartment: 'micro', species: 'K' },
        { protein: 'diff', compartment: 'cell', species: 'Na' },
      ],
    }
    const { paths, dependences } = layoutSpecies(reads, joined)
    // Its flows at its two ends are one run through the joint, along its way.
    expect(paths.map((path) => [path.upstream, path.downstream])).toEqual([['cell', 'micro']])
    expect(paths[0].legs.way).toContain('L260,150')
    // Each read ends at the joint's end on its compartment's side, just out of it.
    const [atp, k, na] = dependences
    expect(k.end).toEqual({ x: 260 - DEPENDENCE_END, y: 150, r: DEPENDENCE_END })
    // Those sharing an end are spread across it, either side of its middle.
    for (const d of [atp, na]) expect(d.end.x).toBe(340 + DEPENDENCE_END)
    expect(Math.abs(atp.end.y - na.end.y)).toBe(12)
    expect((atp.end.y + na.end.y) / 2).toBe(150)
  })

  it('draws a dependence to a process card that only reads a species', () => {
    const inCell = new Map([...layout, ['works', { kind: 'cytosolic', cell: 'cell', x: 60, y: 260 }]])
    const reads = { ...network, paths: [], dependences: [{ protein: 'works', compartment: 'cell', species: 'K' }] }
    const [dependence] = layoutSpecies(reads, inCell).dependences
    expect(dependence).toMatchObject({ protein: 'works', species: 'K', end: { r: DEPENDENCE_END } })
  })

  it('draws no path for a protein not in a membrane', () => {
    const tray = new Map([...layout, ['porter', { kind: 'tray', x: 0, y: 0 }]])
    expect(layoutSpecies(network, tray).paths).toEqual([])
  })
})

// The epithelial cell's seven species (see epithelialCell), four of them coupled to no protein.
const species = [
  ['Glc', 'D-glucose', ['glut2api', 'glut2bas']],
  ['K', 'K⁺', ['kir', 'nka']],
  ['Na', 'Na⁺', ['sglt1', 'nka']],
  ['ATP', 'ATP', []],
  ['ADP', 'ADP', []],
  ['Pi', 'Pi', []],
  ['H', 'H⁺', []],
]
const cellNetwork = (order = species) => ({
  compartments: new Map([['cell', order.map(([id, label]) => token(id, label))]]),
  links: [
    ...order.flatMap(([id, , proteins]) => proteins.map((p) => ({ protein: p, compartment: 'cell', species: id }))),
    // ATP and ADP are coupled to the pump, but no path is drawn for them.
    ...['ATP', 'ADP'].map((id) => ({ protein: 'nka', compartment: 'cell', species: id })),
  ],
  paths: order.flatMap(([id, , proteins]) =>
    proteins.map((p) => ({ protein: p, species: id, outside: 'outside', inside: 'cell' })),
  ),
})
const boxOf = (t) => ({ x: t.x - t.width / 2, y: t.y - t.height / 2, width: t.width, height: t.height })

describe('placing a cell’s tokens around what else is in it', () => {
  it('sits the row evenly in the cell, inside the membrane, clear of names and of each other', () => {
    const cell = epithelialCell()
    const { tokens } = layoutSpecies(cellNetwork(), cell, { labelOf })
    const boxes = tokens.map(boxOf)
    const left = Math.min(...boxes.map((b) => b.x))
    const right = 440 - Math.max(...boxes.map((b) => b.x + b.width))
    expect(Math.abs(left - right)).toBeLessThanOrEqual(24)
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(CELL_INSET)
      expect(b.y).toBeGreaterThanOrEqual(CELL_INSET)
      expect(b.x + b.width).toBeLessThanOrEqual(440 - CELL_INSET)
      expect(b.y + b.height).toBeLessThanOrEqual(240 - CELL_INSET)
    }
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(hits(a, b)).toBe(false)))
    const obstacles = obstaclesOf('cell', cell, labelOf)
    expect(obstacles.length).toBe(11)
    for (const b of boxes) for (const o of obstacles) expect(hits(b, o)).toBe(false)
  })

  it('keeps coupled tokens in the order of their proteins, and the rest in label order', () => {
    const { tokens } = layoutSpecies(cellNetwork(), epithelialCell(), { labelOf })
    const order = [...tokens].sort((a, b) => a.x - b.x).map((t) => t.species)
    expect(order.filter((id) => ['Glc', 'K', 'Na'].includes(id))).toEqual(['Glc', 'K', 'Na'])
    expect(order.filter((id) => ['ADP', 'ATP', 'H', 'Pi'].includes(id))).toEqual(['ADP', 'ATP', 'H', 'Pi'])
  })

  it('lines a token up with a protein only when a path is drawn to it', () => {
    const { tokens } = layoutSpecies(cellNetwork(), epithelialCell(260), { labelOf })
    const rows = [...new Set(tokens.map((t) => t.y))]
    for (const row of rows) {
      const boxes = tokens.filter((t) => t.y === row).map(boxOf)
      const left = Math.min(...boxes.map((b) => b.x))
      const right = 260 - Math.max(...boxes.map((b) => b.x + b.width))
      if (boxes.length > 1) expect(Math.abs(left - right)).toBeLessThanOrEqual(40)
    }
  })

  it('places the same however the species are listed', () => {
    const at = (order) =>
      Object.fromEntries(
        layoutSpecies(cellNetwork(order), epithelialCell(), { labelOf }).tokens.map((t) => [t.key, [t.x, t.y]]),
      )
    expect(at([...species].reverse())).toEqual(at(species))
    expect(at(species)).toEqual(at(species))
  })

  it('places tokens that want the same spot the same way round however they are listed', () => {
    const pumped = [
      ['Na', 'Na⁺', ['nka']],
      ['K', 'K⁺', ['nka']],
    ]
    const at = (order) =>
      Object.fromEntries(
        layoutSpecies(cellNetwork(order), epithelialCell(), { labelOf }).tokens.map((t) => [t.key, [t.x, t.y]]),
      )
    expect(at([...pumped].reverse())).toEqual(at(pumped))
  })

  it('wraps onto more rows in a cell too narrow for one, still clear of the membrane and of each other', () => {
    const cell = epithelialCell(260)
    const { tokens } = layoutSpecies(cellNetwork(), cell, { labelOf })
    const rows = [...new Set(tokens.map((t) => t.y))].sort((a, b) => a - b)
    expect(rows.length).toBeGreaterThan(1)
    expect(rows[1] - rows[0]).toBeGreaterThanOrEqual(TOKEN.height + TOKEN.gap)
    const boxes = tokens.map(boxOf)
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(CELL_INSET)
      expect(b.x + b.width).toBeLessThanOrEqual(260 - CELL_INSET)
    }
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(hits(a, b)).toBe(false)))
  })

  it('moves the row off its usual line when something is drawn there', () => {
    const item = { index: 0, label: 'Na⁺', size: 40, cross: TOKEN.height, want: 100, crossAt: null }
    const inner = { x: 0, y: 0, width: 200, height: 200 }
    const free = placeTokens([item], { inner, across: true, line: 100 })
    expect(free[0]).toEqual({ x: 100, y: 100 })
    const obstacles = [{ x: 0, y: 90, width: 200, height: 20 }]
    const [moved] = placeTokens([item], { inner, across: true, line: 100, obstacles })
    expect(moved.x).toBe(100)
    expect(Math.abs(moved.y - 100)).toBeGreaterThanOrEqual(10 + TOKEN.height / 2)
    expect(Math.abs(moved.y - 100)).toBeLessThanOrEqual(10 + TOKEN.height / 2 + 8 + 2)
  })

  it('splits uncoupled tokens between the ends of a row to even out the space either side', () => {
    const items = [
      { index: 0, label: 'X', size: 40, want: 50 },
      { index: 1, label: 'A', size: 40, want: null },
      { index: 2, label: 'B', size: 40, want: null },
    ]
    const centres = arrangeRow(items, [0, 400], 8)
    expect(centres[0]).toBe(50)
    expect(centres[1]).toBeGreaterThan(50)
    expect(centres[2] - centres[1]).toBe(48)
  })

  it('keeps a region’s coupled token under its protein, along its far edge, with others beside it', () => {
    const lumen = [token('Na', 'Na⁺'), token('K', 'K⁺'), token('Cl', 'Cl⁻')]
    const crowded = { ...network, compartments: new Map([['lumen', lumen]]) }
    const { tokens } = layoutSpecies(crowded, layout)
    const na = tokens.find((t) => t.species === 'Na')
    expect(na.x).toBe(300)
    expect(new Set(tokens.map((t) => t.y)).size).toBe(1)
    expect(na.y).toBeLessThan(60 + 70)
  })

  it('runs a side region’s tokens down it, along its far edge', () => {
    const side = new Map([
      ['cell', { kind: 'cell', rect: { x: 200, y: 0, width: 400, height: 400 } }],
      ['space', { kind: 'region', rect: { x: 40, y: 0, width: 140, height: 400 } }],
      ['porter', { kind: 'protein', cell: 'cell', x: 200, y: 150, outward: Position.Left }],
    ])
    const net = {
      compartments: new Map([['space', [token('Na', 'Na⁺'), token('K', 'K⁺'), token('Cl', 'Cl⁻')]]]),
      links: [{ protein: 'porter', compartment: 'space', species: 'Na' }],
      paths: [{ protein: 'porter', species: 'Na', outside: 'space', inside: 'cell' }],
    }
    const { tokens } = layoutSpecies(net, side)
    expect(new Set(tokens.map((t) => t.x)).size).toBe(1)
    expect(tokens[0].x).toBeLessThan(40 + 70)
    expect(tokens.find((t) => t.species === 'Na').y).toBe(150)
  })
})

describe('a compartment’s own order of its tokens', () => {
  const readingOrder = (tokens) =>
    [...tokens].sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x).map((t) => t.species)

  it('fills the places worked out for its tokens in the order given, the rest after by label', () => {
    const cell = epithelialCell()
    const auto = layoutSpecies(cellNetwork(), cell, { labelOf }).tokens
    const order = ['Pi', 'Na', 'ATP']
    const { tokens } = layoutSpecies(cellNetwork(), cell, { labelOf, orderOf: (id) => id === 'cell' && order })
    expect(readingOrder(tokens)).toEqual(['Pi', 'Na', 'ATP', 'ADP', 'Glc', 'H', 'K'])
    // About where the automatic layout had them, on the same row, apart and inside the membrane.
    expect(new Set(tokens.map((t) => t.y))).toEqual(new Set(auto.map((t) => t.y)))
    const boxes = tokens.map(boxOf)
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(hits(a, b)).toBe(false)))
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(CELL_INSET)
      expect(b.x + b.width).toBeLessThanOrEqual(440 - CELL_INSET)
    }
  })

  it('keeps each row as many tokens as before when they wrap', () => {
    const cell = epithelialCell(260)
    const auto = layoutSpecies(cellNetwork(), cell, { labelOf }).tokens
    const reversed = readingOrder(auto).reverse()
    const { tokens } = layoutSpecies(cellNetwork(), cell, { labelOf, orderOf: () => reversed })
    expect(readingOrder(tokens)).toEqual(reversed)
    const perRow = (list) =>
      [...new Set(list.map((t) => t.y))].sort((a, b) => a - b).map((y) => list.filter((t) => t.y === y).length)
    expect(perRow(tokens)).toEqual(perRow(auto))
  })

  it('places only the compartment asked for, as it would among the rest', () => {
    const cell = epithelialCell()
    const order = ['Pi', 'Na', 'ATP']
    const orderOf = (id) => id === 'cell' && order
    const all = placeSpeciesTokens(cellNetwork(), cell, { labelOf, orderOf })
    const only = placeSpeciesTokens(cellNetwork(), cell, { labelOf, orderOf, only: 'cell' })
    expect(only).toEqual(all.filter((t) => t.nodeId === 'cell'))
    expect(placeSpeciesTokens(cellNetwork(), cell, { labelOf, only: 'nowhere' })).toEqual([])
  })

  it('places as worked out without an order', () => {
    const at = (orderOf) =>
      layoutSpecies(cellNetwork(), epithelialCell(), { labelOf, orderOf }).tokens.map((t) => [t.key, t.x, t.y])
    expect(at(() => [])).toEqual(at(undefined))
  })

  it('gives each token the row it can be dragged along, inside its compartment', () => {
    const tokens = placeSpeciesTokens(network, layout)
    const cellToken = tokens.find((t) => t.nodeId === 'cell')
    expect(cellToken.row).toEqual({ axis: 'x', low: CELL_INSET, high: 600 - CELL_INSET })
  })

  it('reads the order a token dragged along its row leaves', () => {
    const { tokens } = layoutSpecies(cellNetwork(), epithelialCell(), { labelOf })
    const before = readingOrder(tokens)
    const [first, second] = before.map((id) => tokens.find((t) => t.species === id))
    expect(chipOrder(tokens, first.key)).toEqual(before)
    expect(chipOrder(tokens, first.key, second.x + 1)).toEqual([second.species, first.species, ...before.slice(2)])
    expect(chipOrder(tokens, 'nowhere::X', 0)).toBeNull()
    // Only its own compartment's tokens.
    const lumen = placeSpeciesTokens(network, layout)
    expect(chipOrder(lumen, 'lumen::Na', 0)).toEqual(['Na'])
  })

  it('moves the dependences’ attachment points along a protein’s face with the order of their tokens', () => {
    const reads = {
      ...network,
      compartments: new Map([['cell', [token('ATP', 'ATP'), token('ADP', 'ADP')]]]),
      paths: [],
      dependences: [
        { protein: 'porter', compartment: 'cell', species: 'ATP', side: 'inside' },
        { protein: 'porter', compartment: 'cell', species: 'ADP', side: 'inside' },
      ],
    }
    const ends = (order) => {
      const { dependences, tokens } = layoutSpecies(reads, layout, { orderOf: () => order })
      const along = dependences.map((d) => [d.species, d.end.x]).sort((a, b) => a[1] - b[1])
      return { tokens: readingOrder(tokens), ends: along }
    }
    const one = ends(['ATP', 'ADP'])
    const other = ends(['ADP', 'ATP'])
    expect(one.tokens).toEqual(['ATP', 'ADP'])
    expect(other.tokens).toEqual(['ADP', 'ATP'])
    expect(one.ends.map(([id]) => id)).toEqual(['ATP', 'ADP'])
    expect(other.ends.map(([id]) => id)).toEqual(['ADP', 'ATP'])
  })
})

describe('species drawn while something is dragged', () => {
  const reads = {
    ...network,
    dependences: [{ protein: 'porter', compartment: 'lumen', species: 'Na', side: 'outside' }],
  }
  const relaid = (moved) =>
    new Map(
      [...layout].map(([id, place]) => {
        const shift = moved[id] ?? moved[place.cell]
        if (!shift) return [id, place]
        if (place.rect)
          return [id, { ...place, rect: { ...place.rect, x: place.rect.x + shift.x, y: place.rect.y + shift.y } }]
        return [id, { ...place, x: place.x + shift.x, y: place.y + shift.y }]
      }),
    )

  it('gives back what was laid out while nothing moved', () => {
    const species = layoutSpecies(reads, layout)
    expect(driftSpecies(species, layout)).toBe(species)
    expect(driftSpecies(species, layout, { moved: new Map() })).toBe(species)
    expect(driftSpecies(null, layout, { moved: new Map([['cell', { x: 1, y: 1 }]]) })).toBeNull()
  })

  it('moves a cell’s tokens and the legs to its proteins with it, keeping what stayed', () => {
    const species = layoutSpecies(reads, layout)
    const shift = { x: 40, y: 30 }
    const drawn = driftSpecies(species, layout, { moved: new Map([['cell', shift]]) })
    const cellToken = drawn.tokens.find((t) => t.key === 'cell::Na')
    expect(cellToken.offset).toEqual(shift)
    // Laid out where it was; only translated.
    expect(cellToken.x).toBe(species.tokens.find((t) => t.key === 'cell::Na').x)
    const lumenToken = drawn.tokens.find((t) => t.key === 'lumen::Na')
    expect(lumenToken).toBe(species.tokens.find((t) => t.key === 'lumen::Na'))
    // Both legs end at the protein, which moved with its cell: each is what a layout with the cell there draws.
    const after = layoutSpecies(reads, relaid({ cell: shift }), { orderOf: () => undefined })
    expect(drawn.paths[0].legs.inside).toBe(after.paths[0].legs.inside)
    expect(drawn.dependences[0].end).toEqual(after.dependences[0].end)
  })

  it('moves the legs whole when the compartments at both ends move together', () => {
    const species = layoutSpecies(reads, layout)
    const shift = { x: -25, y: 10 }
    const drawn = driftSpecies(species, layout, {
      moved: new Map([
        ['cell', shift],
        ['lumen', shift],
      ]),
    })
    const after = layoutSpecies(reads, relaid({ cell: shift, lumen: shift }))
    expect(drawn.paths[0].legs).toEqual(after.paths[0].legs)
    expect(drawn.dependences[0].d).toBe(after.dependences[0].d)
  })

  it('draws a token put somewhere of its own there, and only its legs again', () => {
    const species = layoutSpecies(reads, layout)
    const lumen = species.tokens.find((t) => t.key === 'lumen::Na')
    const drawn = driftSpecies(species, layout, { placed: new Map([['lumen::Na', { x: lumen.x + 60, y: lumen.y }]]) })
    expect(drawn.tokens.find((t) => t.key === 'lumen::Na').offset).toEqual({ x: 60, y: 0 })
    expect(drawn.paths[0].legs.inside).toBe(species.paths[0].legs.inside)
    expect(drawn.paths[0].legs.outside).not.toBe(species.paths[0].legs.outside)
    expect(drawn.paths[0].legs.outside.startsWith(`M${lumen.x + 60},`)).toBe(true)
    // Its dependence's circle stays at the protein.
    expect(drawn.dependences[0].end).toEqual(species.dependences[0].end)
  })
})

describe('species in a cell with pieces inside it', () => {
  const cell = { x: 0, y: 0, width: 800, height: 600 }
  const layout = new Map([
    ['cell', { kind: 'cell', rect: cell, folds: [{ facetId: 'tubule', edge: 'top', at: 700, half: 38, depth: 400 }] }],
    ['sr', { kind: 'cell', rect: { x: 250, y: 250, width: 280, height: 170 }, parent: 'cell' }],
    ['cleft', { kind: 'region', rect: { x: 520, y: 270, width: 130, height: 130 }, parent: 'cell', form: 'inner' }],
    ['outside', { kind: 'region', rect: { x: -80, y: -140, width: 960, height: 180 } }],
    ['lcc', { kind: 'protein', cell: 'cell', part: 'tubule', x: 662, y: 300, rotation: 90, outward: 'right' }],
  ])

  it('keeps the cell’s tokens clear of its organelles, microdomains and folds', async () => {
    const { obstaclesOf } = await import('../../../../src/services/bioView/speciesLayout.js')
    const boxes = obstaclesOf('cell', layout)
    const covers = (rect) =>
      boxes.some(
        (box) =>
          box.x <= rect.x &&
          box.y <= rect.y &&
          box.x + box.width >= rect.x + rect.width &&
          box.y + box.height >= rect.y + rect.height,
      )
    expect(covers(layout.get('sr').rect)).toBe(true)
    expect(covers(layout.get('cleft').rect)).toBe(true)
    expect(covers({ x: 662, y: 0, width: 76, height: 400 })).toBe(true)
    // A microdomain's own tokens are not kept out of it by the cell it lies in.
    const inner = obstaclesOf('cleft', layout)
    expect(inner.some((box) => box.width >= cell.width)).toBe(false)
  })

  it.each([
    ['a region', 'outside', { kind: 'region', rect: { x: 0, y: 0, width: 600, height: 400 } }],
    ['a cell', 'cell', { kind: 'cell', rect: { x: 0, y: 0, width: 600, height: 400 } }],
  ])('keeps %s’s tokens clear of its flux zones and the processes in them', async (_, id, place) => {
    const { obstaclesOf } = await import('../../../../src/services/bioView/speciesLayout.js')
    const zone = { x: 40, y: 40, width: 200, height: 120 }
    const zoned = new Map([
      [id, place],
      ['zone', { kind: 'zone', cell: id, rect: zone }],
      ['sink', { kind: 'cytosolic', symbol: true, cell: id, x: 140, y: 90 }],
    ])
    const without = obstaclesOf(id, new Map([[id, place]])).length
    const boxes = obstaclesOf(id, zoned)
    expect(boxes).toContainEqual(zone)
    // The zone, and the process's symbol and name.
    expect(boxes.length).toBeGreaterThan(without + 1)
  })

  it('runs the path to the outside of a fold’s protein in at the fold’s mouth and down its lumen', async () => {
    const { routeSpecies } = await import('../../../../src/services/bioView/speciesLayout.js')
    const network = {
      paths: [{ protein: 'lcc', species: 'Ca', outside: 'outside', inside: 'cleft' }],
      dependences: [],
      exchanges: [],
    }
    const tokens = [
      { key: 'outside::Ca', x: 400, y: -70, width: 40, height: 22 },
      { key: 'cleft::Ca', x: 580, y: 330, width: 40, height: 22 },
    ]
    const [path] = routeSpecies(network, layout, tokens).paths
    // From the token to the mouth, then straight down the middle of the lumen to level with the protein.
    expect(path.legs.outside).toMatch(/ L700,300 L[\d.]+,[\d.]+$/)
    expect(path.legs.outside).toContain('700,0')
    expect(path.legs.inside).not.toContain(' L')
  })
})

describe('a protein’s flow on one side only', () => {
  it('draws a protein’s one-sided flow as one leg between the token and its face on that side', () => {
    const network = {
      paths: [],
      dependences: [],
      exchanges: [{ process: 'porter', compartment: 'cell', species: 'ATP', label: 'ATP', variable: 'v', produces: 1, side: 'inside' }],
    }
    const tokens = [{ key: 'cell::ATP', x: 300, y: 330, width: 40, height: 22 }]
    // ATP used up: from the token into the protein.
    const [path] = routeSpecies(network, layout, tokens, { flowOf: () => ({ direction: 'in', size: 1 }) }).paths
    expect(path).toMatchObject({ key: 'porter::ATP::cell', protein: 'porter', species: 'ATP', direction: 'in' })
    expect(path.ends.process).toMatchObject({ token: 'cell::ATP', toToken: false })
    // The inside face of a protein facing up is below it, towards the token.
    expect(path.ends.process.face.point.y).toBeGreaterThan(200)
    expect(path.head).toBeGreaterThan(0)
  })
})

describe('keeping a crowded compartment’s tokens clear', () => {
  const grown = (b, by) => ({ x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by })

  it('slides the row along when nowhere across its line is clear', () => {
    const item = { index: 0, label: 'Na⁺', size: 40, cross: TOKEN.height, want: 100, crossAt: null }
    const inner = { x: 0, y: 0, width: 400, height: 100 }
    const wall = { x: 0, y: 0, width: 200, height: 100 }
    const [at] = placeTokens([item], { inner, across: true, line: 50, obstacles: [wall] })
    expect(hits(boxOf({ ...at, width: 40, height: TOKEN.height }), grown(wall, 5))).toBe(false)
    // As little as clears it.
    expect(at.x).toBeLessThanOrEqual(200 + 6 + 20 + 8)
  })

  it('wraps onto shorter rows, closer together, to fit beside what fills the rest', () => {
    const items = ['ADP', 'ATP', 'H⁺', 'Pi', 'K⁺', 'Na⁺', 'D-glucose'].map((label, index) => ({
      index,
      label,
      size: tokenWidth(label),
      cross: TOKEN.height,
      want: null,
      crossAt: null,
    }))
    // Room for two rows only on the right, and then only with the spaces between them closed up.
    const inner = { x: 0, y: 0, width: 400, height: 60 }
    const wall = { x: 0, y: 0, width: 400 - 226 - 6, height: 60 }
    const centres = placeTokens(items, { inner, across: true, line: 30, obstacles: [wall] })
    const boxes = centres.map((at, i) => boxOf({ ...at, width: items[i].size, height: TOKEN.height }))
    expect(new Set(centres.map((at) => at.y)).size).toBe(2)
    for (const b of boxes) expect(hits(b, wall)).toBe(false)
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(hits(a, b)).toBe(false)))
  })

  // A microdomain against the bottom of its cell, an exchange's arrows coming into it, and two proteins in the stretch
  // of membrane under it, their names in it.
  const microdomain = new Map([
    ['cell', { kind: 'cell', rect: { x: 0, y: 0, width: 800, height: 300 } }],
    ['micro', { kind: 'region', parent: 'cell', rect: { x: 480, y: 160, width: 300, height: 140 } }],
    ['nka', protein(560, 300, Position.Bottom)],
    ['katp', protein(690, 300, Position.Bottom)],
    ['piece:arrow', { kind: 'link', joint: 'arrow', zone: { x: 380, y: 176, width: 190, height: 88 } }],
  ])
  const crowdedLabel = (id) => ({ name: { micro: 'Microdomain', cell: 'cell' }[id] ?? id.toUpperCase(), detail: '' })

  it('keeps a microdomain’s tokens off its proteins’ names and the joints in it', () => {
    const obstacles = obstaclesOf('micro', microdomain, crowdedLabel)
    const [, nkaName] = proteinBoxes(microdomain.get('nka'), crowdedLabel('nka'))
    expect(obstacles).toContainEqual(nkaName)
    expect(obstacles).toContainEqual(microdomain.get('piece:arrow').zone)
  })

  it('places a crowded microdomain’s tokens clear of everything in it and of each other', () => {
    const labels = ['ADP', 'ATP', 'H⁺', 'Pi', 'K⁺', 'Na⁺', 'D-glucose']
    const net = {
      compartments: new Map([['micro', labels.map((label) => token(label, label))]]),
      links: [],
      paths: [],
    }
    const tokens = placeSpeciesTokens(net, microdomain, { labelOf: crowdedLabel })
    const boxes = tokens.map(boxOf)
    const { rect } = microdomain.get('micro')
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(rect.x)
      expect(b.x + b.width).toBeLessThanOrEqual(rect.x + rect.width)
      for (const o of obstaclesOf('micro', microdomain, crowdedLabel)) expect(hits(b, o)).toBe(false)
    }
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(hits(a, b)).toBe(false)))
  })
})

describe('laying tokens out so their links read cleanly', () => {
  // A cell over a capillary, three pumps in its bottom membrane, each reading one species in the cell.
  const pumps = new Map([
    ['cell', { kind: 'cell', rect: { x: 0, y: 0, width: 600, height: 300 } }],
    ['blood', { kind: 'region', rect: { x: 0, y: 300, width: 600, height: 150 } }],
    ['p1', protein(150, 300, Position.Bottom)],
    ['p2', protein(300, 300, Position.Bottom)],
    ['p3', protein(450, 300, Position.Bottom)],
  ])
  const reading = {
    compartments: new Map([['cell', [token('A', 'A'), token('M', 'M'), token('Z', 'Z')]]]),
    links: [],
    paths: [],
    dependences: [
      { protein: 'p1', compartment: 'cell', species: 'Z' },
      { protein: 'p2', compartment: 'cell', species: 'M' },
      { protein: 'p3', compartment: 'cell', species: 'A' },
    ],
  }

  it('orders a row’s tokens by where their links end, not by label', () => {
    const { tokens } = layoutSpecies(reading, pumps)
    expect([...tokens].sort((a, b) => a.x - b.x).map((t) => t.species)).toEqual(['Z', 'M', 'A'])
  })

  it('sits the block on the side its links go, and its links don’t cross', () => {
    const { tokens, dependences } = layoutSpecies(reading, pumps)
    for (const t of tokens) expect(t.y).toBeGreaterThan(150)
    // Each leg runs from its token down to its pump, so taken in order along the row their ends are in order too.
    const ends = dependences.map((d) => ({ species: d.species, x: d.end.x }))
    const byToken = [...tokens].sort((a, b) => a.x - b.x).map((t) => ends.find((e) => e.species === t.species).x)
    expect(byToken).toEqual([...byToken].sort((a, b) => a - b))
  })

  it('leaves a token from the side its face looks back at, where there is room to turn', () => {
    const token = { x: 0, y: 0, width: 40, height: 22 }
    // Well off to the side and below, a face looking up is met from the token's bottom, not along its row.
    const below = legStart(token, { x: 150, y: 40 }, { x: 0, y: -1 })
    expect(below.toward).toEqual({ x: 0, y: 1 })
    expect(below.reach).toBeLessThanOrEqual((40 - 11) / 2)
    // Too close to turn, it goes out of the side as before.
    expect(legStart(token, { x: 150, y: 15 }, { x: 0, y: -1 }).toward).toEqual({ x: 1, y: 0 })
  })

  it('links a microdomain to the inside face of a protein in its cell', () => {
    const inside = new Map([
      ['cell', { kind: 'cell', rect: { x: 0, y: 0, width: 600, height: 300 } }],
      ['micro', { kind: 'region', parent: 'cell', rect: { x: 300, y: 150, width: 280, height: 150 } }],
      ['nka', protein(400, 300, Position.Bottom)],
    ])
    const net = {
      compartments: new Map([['micro', [token('ATP', 'ATP')]]]),
      links: [],
      paths: [],
      dependences: [{ protein: 'nka', compartment: 'micro', species: 'ATP' }],
    }
    const { dependences } = layoutSpecies(net, inside)
    expect(dependences[0].end.y).toBeLessThan(300)
  })
})
