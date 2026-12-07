import { describe, expect, it } from 'vitest'
import { ref } from 'vue'

import { growthNote, previewOf, tubeGhostBottom, usePiecePreview } from '../../../src/composables/usePiecePreview.js'

describe('previewOf', () => {
  const highlights = [{ type: 'rect', rect: { x: 0, y: 0, width: 10, height: 10 } }]

  it('says why a drop can’t go there, with nothing outlined', () => {
    expect(previewOf({ key: 'k', invalid: 'Full', highlights })).toEqual({
      key: 'k',
      invalid: 'Full',
      highlights: [],
      ghosts: [],
    })
  })

  it('says why where the drop would leave no pieces, its target still outlined', () => {
    const shown = previewOf({ key: 'k', label: 'Add', highlights }, { errors: ['A tube needs two ends.'] })
    expect(shown.invalid).toBeTruthy()
    expect(shown.label).toBeUndefined()
    expect(shown.highlights).toBe(highlights)
    expect(shown.ghosts).toEqual([])
  })

  it('shows what it would do, with its ghosts', () => {
    const ghosts = [{ type: 'rect', kind: 'compartment', rect: {} }]
    expect(previewOf({ key: 'k', label: 'Add', highlights }, { pieces: [], ghosts })).toEqual({
      key: 'k',
      label: 'Add',
      highlights,
      ghosts,
    })
  })
})

describe('growthNote', () => {
  it('says a membrane round what is there makes it a cell, growing it where it must', () => {
    expect(growthNote([{ type: 'rect', was: {} }])).toBe('Rounds its corners as a cell')
    expect(growthNote([{ type: 'rect', was: {}, grows: true }])).toBe('Rounds its corners, and grows to fit a cell')
  })

  it('names what grows and what moves out of the way', () => {
    expect(growthNote([{ type: 'grows', label: 'Cell' }])).toBe('Cell grows to fit it')
    expect(
      growthNote([
        { type: 'grows', label: 'A' },
        { type: 'grows', label: 'B' },
        { type: 'moves', label: 'C' },
      ]),
    ).toBe('A and B grow to fit it; C moves out of the way')
  })

  it('says nothing where nothing changes', () => {
    expect(growthNote([{ type: 'rect', kind: 'compartment' }])).toBeNull()
  })
})

describe('tubeGhostBottom', () => {
  const joint = { type: 'joint', rect: { x: 0, y: 0, width: 100, height: 40 } }

  it('puts the label below a tube’s ghost it would sit on', () => {
    expect(tubeGhostBottom([joint], { x: 10, y: 10 })).toBe(40)
    // A vessel is drawn wide either side of its way.
    const conduit = {
      type: 'conduit',
      points: [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
      ],
    }
    expect(tubeGhostBottom([conduit], { x: 50, y: 90 })).toBe(134)
  })

  it('leaves it by the pointer clear of them, and for any other ghost', () => {
    expect(tubeGhostBottom([joint], { x: 10, y: 200 })).toBeNull()
    expect(tubeGhostBottom([{ type: 'rect', rect: joint.rect }], { x: 10, y: 10 })).toBeNull()
  })
})

describe('usePiecePreview', () => {
  const viewport = ref({ x: 100, y: 50, zoom: 2 })

  it('shows a drop by the pointer, in the view’s coordinates, and clears it', () => {
    const { piecePreview, pieceLabel, showPieceDrop, clearPiecePreview } = usePiecePreview(viewport)
    expect(pieceLabel.value).toBeNull()
    showPieceDrop({ scene: null, drop: { key: 'k', invalid: 'No room' } }, { x: 10, y: 20 })
    expect(piecePreview.value).toMatchObject({ key: 'k', invalid: 'No room' })
    expect(pieceLabel.value).toEqual({ left: 138, top: 108, text: 'No room', invalid: true })
    clearPiecePreview()
    expect(piecePreview.value).toBeNull()
    expect(pieceLabel.value).toBeNull()
  })

  it('works a drop out again only where its target is a new one, moving its label', () => {
    const { piecePreview, pieceLabel, showPieceDrop } = usePiecePreview(viewport)
    showPieceDrop({ scene: null, drop: { key: 'k', invalid: 'No room' } }, { x: 10, y: 20 })
    const shown = piecePreview.value
    showPieceDrop({ scene: null, drop: { key: 'k', invalid: 'Changed' } }, { x: 30, y: 20 })
    expect(piecePreview.value).toBe(shown)
    expect(pieceLabel.value.left).toBe(178)
  })
})
