// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import DocsMarkedText from '../../../../src/components/docs/DocsMarkedText.vue'

describe('DocsMarkedText', () => {
  it('marks the matched parts and leaves the rest as text', () => {
    const wrapper = mount({
      components: { DocsMarkedText },
      template: '<p><DocsMarkedText :parts="parts" /></p>',
      data: () => ({
        parts: [
          { text: 'Run a ', match: false },
          { text: 'sim', match: true },
          { text: 'ulation', match: false },
        ],
      }),
    })
    expect(wrapper.html()).toContain('<p>Run a <mark class="docs-search-mark">sim</mark>ulation</p>')
  })
})
