import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'

import { externalLinks } from '../../../src/utils/markdown.js'

describe('externalLinks', () => {
  it('opens links in a new tab without a handle on the page', () => {
    const md = new MarkdownIt().use(externalLinks)
    expect(md.render('[a](https://example.org)')).toBe(
      '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer">a</a></p>\n',
    )
  })
})
