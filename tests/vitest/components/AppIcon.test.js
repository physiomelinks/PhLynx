// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import AppIcon from '../../../src/components/AppIcon.vue'

const Glyph = { template: '<svg class="glyph" />' }

describe('AppIcon', () => {
  it('draws a class string on an element, with the classes given', () => {
    const wrapper = mount(AppIcon, { props: { icon: 'pi pi-save' }, attrs: { class: 'menu-icon' } })
    expect(wrapper.element.tagName).toBe('I')
    expect([...wrapper.element.classList].sort()).toEqual(['menu-icon', 'pi', 'pi-save'])
  })

  it('draws a class string on the tag asked for', () => {
    expect(mount(AppIcon, { props: { icon: 'pi pi-send', tag: 'span' } }).element.tagName).toBe('SPAN')
  })

  it('draws an icon component, passing the classes to it', () => {
    const wrapper = mount(AppIcon, { props: { icon: Glyph }, attrs: { class: 'menu-icon' } })
    expect(wrapper.find('svg.glyph.menu-icon').exists()).toBe(true)
  })
})
