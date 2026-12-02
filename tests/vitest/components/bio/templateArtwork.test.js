// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import BioCell from '../../../../src/components/bio/BioCell.vue'
import BioRegion from '../../../../src/components/bio/BioRegion.vue'
import { NECK, neckPocket, notchPath } from '../../../../src/services/bioView/geometry.js'

const facetLabels = [
  { facetId: 'apical', label: 'Apical membrane', edge: 'top' },
  { facetId: 'basolateral', label: 'Basolateral membrane', edge: 'bottom' },
  { facetId: 'pre', label: 'Presynaptic', edge: 'right' },
  { facetId: 'post', label: 'Postsynaptic', edge: 'right' },
]
const cell = (data) => mount(BioCell, { props: { data: { name: 'Cell', ...data }, width: 240, height: 200 } })

describe('template artwork', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('draws a cell as a cell, its bilayer round it, never asking for a module', () => {
    // A cell is never without its module; for the moment it is made before it, it is drawn as one anyway.
    for (const data of [{ instance: 'bt-1' }, { empty: true, instance: 'bt-1', facetLabels }]) {
      const drawn = cell(data)
      expect(drawn.find('[data-testid=bio-bilayer]').exists()).toBe(true)
      expect(drawn.find('[data-testid=bio-empty-hint]').exists()).toBe(false)
    }
  })

  it('names a template cell’s facets along their edges, sharing an edge between two', () => {
    const labels = cell({ instance: 'bt-1', facetLabels }).findAll('[data-testid=bio-facet-label]')
    expect(labels.map((label) => [label.text(), label.classes().find((c) => c.startsWith('bio-cell__facet--'))])).toEqual([
      ['Apical membrane', 'bio-cell__facet--top'],
      ['Basolateral membrane', 'bio-cell__facet--bottom'],
      ['Presynaptic', 'bio-cell__facet--right'],
      ['Postsynaptic', 'bio-cell__facet--right'],
    ])
    expect(labels[2].attributes('style')).toContain('top: 0%')
    expect(labels[3].attributes('style')).toContain('top: 50%')
  })

  it('puts a facet’s name where the layout placed it, outside the membrane clear of the proteins', () => {
    const placed = [{ facetId: 'apical', label: 'Apical membrane', edge: 'top', x: 30, y: -26, width: 94, height: 12 }]
    const label = cell({ instance: 'bt-1', facetLabels: placed }).find('[data-testid=bio-facet-label]')
    const style = label.attributes('style')
    for (const part of ['left: 30px', 'top: -26px', 'width: 94px', 'height: 12px']) expect(style).toContain(part)
  })

  it('draws a compartment in its template’s tone and against its edge, never asking for a module', () => {
    const region = mount(BioRegion, {
      props: { data: { name: 'Synaptic cleft', empty: true, instance: 'bt-1', tone: 'violet', edge: 'right' } },
    })
    expect(region.classes()).toEqual(expect.arrayContaining(['bio-region--tone-violet', 'bio-region--edge-right']))
    expect(region.classes()).not.toContain('bio-region--empty')
    expect(region.find('[data-testid=bio-empty-hint]').exists()).toBe(false)
  })

  it('pinches a rod’s cell to two bodies and a channel: a flat pocket from each side, in the colour outside, unnamed', () => {
    const box = { x: 0, y: 0, width: 600, height: 200 }
    const necks = ['top', 'bottom'].map((edge) => ({ ...neckPocket(box, { edge, at: 0.5 }), tone: 'sky' }))
    const drawn = mount(BioCell, {
      props: { data: { name: 'Cell', instance: 'bt-1', necks }, width: 600, height: 200 },
    })
    const gaps = drawn.findAll('[data-testid=bio-neck]')
    expect(gaps).toHaveLength(2)
    expect(gaps[0].classes()).toContain('bio-cell__lumen--sky')
    // Each gap is the pocket's own outline: round its mouth's corners, down to the channel's wall.
    expect(gaps.map((gap) => gap.attributes('d'))).toEqual(necks.map((neck) => notchPath(box, neck)))
    expect(drawn.findAll('[data-testid=bio-fold]')).toHaveLength(0)
    expect(drawn.findAll('[data-testid=bio-facet-label]')).toHaveLength(0)
    // Its outline, and so its cytosol and bilayer, turns in round each pocket's rounded mouth and along the channel.
    const cytosol = drawn.find('.bio-cell__cytosol').attributes('d')
    expect(cytosol).toContain('A 33 33 0 0 1')
    expect(cytosol).toContain(`L ${300 - NECK.half - 7} 65 A 14 14 0 0 0 ${300 - NECK.half + 7} 79`)
    expect(cytosol).not.toContain('A 45 45 0 0 0')
    // The bilayer round each pocket's corners: two of its mouth's, two inner ones, whose outer heads meet in a point.
    const corners = drawn.findAll('[data-testid=bio-bilayer] .bio-bilayer > g[transform]')
    expect(corners).toHaveLength(8)
    const heads = corners.map((corner) => corner.findAll('.bio-bilayer__heads').map((path) => path.attributes('d')))
    expect(heads.filter(([outer]) => outer === '')).toHaveLength(4)
    expect(heads.every(([, inner]) => inner)).toBe(true)
  })

  it('draws a rod segment’s skin in its body, its fill over its half of the channel', () => {
    const body = { x: 85, y: 0, width: 355, height: 240 }
    const skinOf = () => ({ href: 'data:image/svg+xml,x', aspect: 'none', opacity: 1 })
    const data = { name: 'Inner segment', tone: 'teal', form: 'inner', width: 440, height: 240, skin: { ref: 'x' } }
    const region = mount(BioRegion, { props: { data: { ...data, body } }, global: { provide: { bioSkinOf: skinOf } } })
    const image = region.find('[data-testid=bio-skin] image')
    expect(['x', 'y', 'width', 'height'].map((key) => Number(image.attributes(key)))).toEqual([85, 0, 355, 240])
    const whole = mount(BioRegion, { props: { data }, global: { provide: { bioSkinOf: skinOf } } })
    expect(Number(whole.find('[data-testid=bio-skin] image').attributes('width'))).toBe(440)
  })

  it('leaves each of a compartment’s cutouts clear', () => {
    const hole = (y) => ({ x: 200, y, width: 96, height: 150, radius: 48 })
    const region = mount(BioRegion, {
      props: { data: { name: 'Outer segment', tone: 'violet', form: 'inner', cutouts: [hole(-48), hole(138)] } },
    })
    const clip = region.attributes('style')
    expect(clip.match(/ M /g)).toHaveLength(2)
    // Its name, in its top-left corner, is clear of them there.
    expect(region.find('.bio-region__label').attributes('style') ?? '').not.toContain('margin-left')
    const notched = mount(BioRegion, {
      props: { data: { name: 'Inner segment', tone: 'teal', form: 'inner', cutouts: [{ ...hole(-48), x: -48 }] } },
    })
    expect(notched.find('.bio-region__label').attributes('style')).toContain('margin-left: 48px')
    // A neck's pocket's hole is its own outline; the name starts past its mouth's rounded corner.
    const d = 'M -115 -20 L -115 0 A 30 30 0 0 1 -85 30 L -85 85 L 85 85 L 85 30 A 30 30 0 0 1 115 0 L 115 -20 Z'
    const necked = mount(BioRegion, {
      props: {
        data: {
          name: 'Inner segment',
          tone: 'teal',
          form: 'inner',
          cutouts: [{ x: -115, y: -20, width: 230, height: 122, d }],
        },
      },
    })
    expect(necked.attributes('style')).toContain(d)
    expect(necked.find('.bio-region__label').attributes('style')).toContain('margin-left: 115px')
  })
})
