import { describe, expect, it } from 'vitest'
import { escapeHtml, escapeRegExp, escapeXml } from '../../../src/utils/escape.js'

describe('escapeHtml', () => {
  it('escapes markup characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
  })
})

describe('escapeXml', () => {
  it('escapes the five XML characters', () => {
    expect(escapeXml(`R&D <"a"> 'b'`)).toBe('R&amp;D &lt;&quot;a&quot;&gt; &apos;b&apos;')
  })

  it('leaves apostrophes when asked', () => {
    expect(escapeXml(`R&D <"a"> 'b'`, { apostrophes: false })).toBe(`R&amp;D &lt;&quot;a&quot;&gt; 'b'`)
  })

  it('writes any value as text', () => {
    expect(escapeXml(1.5)).toBe('1.5')
  })
})

describe('escapeRegExp', () => {
  it('matches text with special characters literally', () => {
    const text = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o'
    expect(new RegExp(`^${escapeRegExp(text)}$`).test(text)).toBe(true)
    expect(new RegExp(`^${escapeRegExp('a.b')}$`).test('axb')).toBe(false)
  })
})
