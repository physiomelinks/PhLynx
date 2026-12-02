import { describe, expect, it } from 'vitest'
import { joinWithAnd, listWithMore, plural } from '../../../src/utils/text.js'

describe('plural', () => {
  it('counts one in the singular and any other number in the plural', () => {
    expect(plural(1, 'file')).toBe('1 file')
    expect(plural(0, 'file')).toBe('0 files')
    expect(plural(2, 'file')).toBe('2 files')
  })

  it('takes an irregular plural', () => {
    expect(plural(1, 'species', 'species')).toBe('1 species')
    expect(plural(3, 'entry', 'entries')).toBe('3 entries')
  })
})

describe('listWithMore', () => {
  it('lists every item when there are no more than the limit', () => {
    expect(listWithMore(['a', 'b'], 2)).toBe('a, b')
    expect(listWithMore([], 3)).toBe('')
  })

  it('counts the items past the limit', () => {
    expect(listWithMore(['a', 'b', 'c', 'd'], 2)).toBe('a, b and 2 more')
  })

  it('takes another separator and lead-in', () => {
    expect(listWithMore(['a', 'b', 'c'], 2, { separator: '; ' })).toBe('a; b and 1 more')
    expect(listWithMore(['a', 'b', 'c'], 1, { more: ' …and ' })).toBe('a …and 2 more')
  })
})

describe('joinWithAnd', () => {
  it('joins the last item with "and"', () => {
    expect(joinWithAnd(['a', 'b', 'c'])).toBe('a, b and c')
    expect(joinWithAnd(['a', 'b'])).toBe('a and b')
  })

  it('returns a single item as it is', () => {
    expect(joinWithAnd(['a'])).toBe('a')
  })
})
