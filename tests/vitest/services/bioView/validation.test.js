import { describe, expect, it } from 'vitest'
import { deepFreeze, idRule, readText, warnUnknown } from '../../../../src/services/bioView/validation.js'

describe('validation helpers', () => {
  it('reads a trimmed text, undefined when blank', () => {
    const errors = []
    expect(readText({ name: '  Cell ' }, 'name', 10, 'Skin', errors)).toBe('Cell')
    expect(readText({ name: '   ' }, 'name', 10, 'Skin', errors)).toBeUndefined()
    expect(errors).toEqual([])
  })

  it('says a required text is missing, and a text is too long or not text', () => {
    const errors = []
    readText({}, 'name', 10, 'Skin', errors, { required: true })
    readText({ name: '  ' }, 'name', 10, 'Skin', errors, { required: true })
    readText({ name: 'a'.repeat(11) }, 'name', 10, 'Skin', errors)
    readText({ name: 3 }, 'name', 10, 'Skin', errors)
    expect(errors).toEqual([
      'Skin: "name" is required.',
      'Skin: "name" is required.',
      'Skin: "name" must be at most 10 characters.',
      'Skin: "name" must be text.',
    ])
  })

  it('warns about unknown keys', () => {
    const warnings = []
    warnUnknown({ id: 'a', odd: 1 }, ['id'], 'Piece', warnings)
    expect(warnings).toEqual(['Piece: unknown key "odd" was ignored.'])
  })

  it('freezes everything in a value, or leaves what is frozen already', () => {
    const inner = { list: [1] }
    const frozen = deepFreeze({ a: { b: [{ c: 1 }] }, inner: Object.freeze(inner) })
    expect(Object.isFrozen(frozen.a.b[0])).toBe(true)
    expect(Object.isFrozen(inner.list)).toBe(true)
    const kept = { list: [1] }
    deepFreeze({ kept: Object.freeze(kept) }, { skipFrozen: true })
    expect(Object.isFrozen(kept.list)).toBe(false)
  })

  it('states an id rule for a length', () => {
    expect(idRule('1-32')).toMatch(/\(1-32 characters\)$/)
  })
})
