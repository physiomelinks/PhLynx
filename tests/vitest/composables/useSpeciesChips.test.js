import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref, shallowRef } from 'vue'

import { useSpeciesChips } from '../../../src/composables/useSpeciesChips.js'

/** Two chips in a row along x in one compartment: Na at 100, K at 200. */
const row = { axis: 'x', low: 0, high: 400 }
const chip = (species, x) => ({
  key: `cell::${species}`,
  nodeId: 'cell',
  species,
  x,
  y: 50,
  width: 40,
  height: 22,
  row,
})
const tokens = [chip('Na', 100), chip('K', 200)]

let wrapper = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

/** Mounts the composable, the pointer in the flow where the screen says (no zoom or pan). */
function setUp({ stored = [] } = {}) {
  const speciesDrift = shallowRef(null)
  const setChoice = vi.fn(async () => {})
  const speciesOrderPreview = vi.fn((nodeId, order) =>
    order.map((species, i) => ({ key: `cell::${species}`, x: i, y: 0 })),
  )
  let chips = null
  wrapper = mount(
    defineComponent({
      setup() {
        chips = useSpeciesChips({
          species: ref({ tokens }),
          speciesDrift,
          pointerAt: (event) => ({ x: event.clientX, y: event.clientY }),
          speciesOrderPreview,
          findNode: () => ({ data: { bioView: { speciesOrder: stored } } }),
          setChoice,
        })
        return () => null
      },
    }),
  )
  return { chips, speciesDrift, setChoice, speciesOrderPreview }
}

const down = (x) => ({ button: 0, clientX: x, clientY: 50 })
const move = (x) => window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: 50 }))
const up = () => window.dispatchEvent(new MouseEvent('pointerup'))

describe('useSpeciesChips', () => {
  it('treats a press that barely moves as a click', () => {
    const { chips, speciesDrift, setChoice } = setUp()
    chips.onChipPointerDown(down(100), tokens[0])
    move(102)
    up()
    expect(chips.draggingChip.value).toBeNull()
    expect(speciesDrift.value).toBeNull()
    expect(setChoice).not.toHaveBeenCalled()
    expect(chips.isDroppedClick()).toBe(false)
  })

  it('moves the chip along its row, the others sliding to where the drop would put them', () => {
    const { chips, speciesDrift, speciesOrderPreview } = setUp()
    chips.onChipPointerDown(down(100), tokens[0])
    move(250)
    expect(chips.draggingChip.value).toBe('cell::Na')
    expect(speciesOrderPreview).toHaveBeenCalledWith('cell', ['K', 'Na'])
    expect(speciesDrift.value.placed.get('cell::Na')).toMatchObject({ x: 250 })
    // Kept within its row.
    move(900)
    expect(speciesDrift.value.placed.get('cell::Na').x).toBe(380)
  })

  it('keeps the order it was dropped in, species not shown kept after, and drops the click that ends it', async () => {
    const { chips, speciesDrift, setChoice } = setUp({ stored: ['Na', 'K', 'Cl'] })
    chips.onChipPointerDown(down(100), tokens[0])
    move(250)
    up()
    // The click the release makes comes straight after it.
    expect(chips.isDroppedClick()).toBe(true)
    expect(chips.isDroppedClick()).toBe(false)
    expect(chips.draggingChip.value).toBeNull()
    await vi.waitFor(() => expect(speciesDrift.value).toBeNull())
    expect(setChoice).toHaveBeenCalledWith('cell', { speciesOrder: ['K', 'Na', 'Cl'] }, 'bio-species-order')
  })

  it('puts every chip back on Escape, keeping the order', () => {
    const { chips, speciesDrift, setChoice } = setUp()
    chips.onChipPointerDown(down(100), tokens[0])
    move(250)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(chips.draggingChip.value).toBeNull()
    expect(speciesDrift.value).toBeNull()
    up()
    expect(setChoice).not.toHaveBeenCalled()
  })

  it('ignores a press other than the main button, and a chip with no row', () => {
    const { chips } = setUp()
    chips.onChipPointerDown({ ...down(100), button: 2 }, tokens[0])
    chips.onChipPointerDown(down(100), { ...tokens[0], row: null })
    move(250)
    expect(chips.draggingChip.value).toBeNull()
  })
})
