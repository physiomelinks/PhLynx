import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref, vShow, withDirectives } from 'vue'

import { useOverflowMenu } from '../../../src/composables/useOverflowMenu.js'
import { stubRowLayout } from '../helpers/rowLayout.js'

// The row's controls, in its order, each 30px wide.
const ROW = ['a', 'b', 'c', 'd', 'e']

/** A row of the controls, hiding those the composable hides, the ids it may hide given first to go first. */
const Row = defineComponent({
  props: { ids: { type: Array, required: true }, label: { type: String, default: '' } },
  setup(props, { expose }) {
    const row = ref(null)
    const overflow = useOverflowMenu(row, ref(props.ids), {
      contents: () => props.label,
      items: () => Object.fromEntries(ROW.map((id) => [id, { label: id.toUpperCase() }])),
    })
    expose(overflow)
    return () =>
      h(
        'div',
        { ref: row, class: 'row' },
        ROW.map((id) =>
          withDirectives(h('span', { key: id }, `${id}${props.label}`), [[vShow, !overflow.hidden.value.has(id)]]),
        ),
      )
  },
})

describe('useOverflowMenu', () => {
  let layout, wrapper
  const mountRow = async (ids = ['e', 'b', 'd']) => {
    wrapper = mount(Row, { props: { ids } })
    await flushPromises()
  }
  const shown = () =>
    wrapper
      .findAll('span')
      .filter((span) => span.element.style.display !== 'none')
      .map((span) => span.text())

  beforeEach(() => {
    layout = stubRowLayout('row')
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.restoreAllMocks()
  })

  it('hides nothing while the row fits', async () => {
    await mountRow()
    expect(shown()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('hides as few as fit, those it may hide in the order given', async () => {
    // 150px of controls in 100px: hiding two leaves 90px.
    layout.width = 100
    await mountRow()
    expect(shown()).toEqual(['a', 'c', 'd'])
  })

  it('hides every control it may, and no more, when even that doesn’t fit', async () => {
    layout.width = 10
    await mountRow()
    expect(shown()).toEqual(['a', 'c'])
  })

  it('fits again when the controls’ contents change', async () => {
    await mountRow()
    layout.width = 100
    await wrapper.setProps({ label: '!' })
    await flushPromises()
    expect(shown()).toEqual(['a!', 'c!', 'd!'])
  })

  it('offers the hidden controls’ items in the row’s order', async () => {
    layout.width = 100
    await mountRow()
    expect(wrapper.vm.moreItems.map((item) => item.label)).toEqual(['B', 'E'])
  })

  it('closes its menu once nothing is hidden', async () => {
    layout.width = 100
    await mountRow()
    const hide = vi.fn()
    wrapper.vm.moreMenu = { hide }
    layout.width = 1000
    await wrapper.vm.fit()
    await flushPromises()
    expect(hide).toHaveBeenCalled()
    expect(wrapper.vm.moreItems).toEqual([])
  })
})
