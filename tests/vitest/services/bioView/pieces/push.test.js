import { describe, expect, it } from 'vitest'
import { pushedClear } from '../../../../../src/services/bioView/pieces/push.js'

const rect = (x, y, width = 100, height = 100) => ({ x, y, width, height })

describe('pushedClear', () => {
  it('pushes what lay to the right on as the other grows, keeping the gap it had', () => {
    expect(pushedClear(rect(0, 0), rect(0, 0, 150), rect(130, 0), rect(130, 0), 40)).toEqual(rect(180, 0))
  })

  it('keeps no more than the gap it is given', () => {
    expect(pushedClear(rect(0, 0), rect(0, 0, 170), rect(200, 0), rect(200, 0), 40)).toEqual(rect(210, 0))
  })

  it('leaves what it doesn’t come near', () => {
    expect(pushedClear(rect(0, 0), rect(0, 0, 110), rect(200, 0), rect(200, 0), 40)).toBeNull()
  })

  it('pushes down what lay below', () => {
    expect(pushedClear(rect(0, 0), rect(0, 0, 100, 150), rect(0, 120), rect(0, 120), 40)).toEqual(rect(0, 170))
  })
})
