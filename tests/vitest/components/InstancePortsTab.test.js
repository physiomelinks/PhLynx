import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import InstancePortsTab from '../../../src/components/InstancePortsTab.vue'
import AnnotationChips from '../../../src/components/AnnotationChips.vue'
import PortVariableSelect from '../../../src/components/PortVariableSelect.vue'
import { mountWithPrime, recordingTooltip } from '../helpers/mounting.js'

const manual = (label = 'flow', variables = ['x']) => ({
  portType: 'general_ports',
  label,
  variables,
  multiportType: 'None',
})
const annotated = () => ({
  portType: 'general_ports',
  label: '',
  variables: ['k'],
  multiportType: 'None',
  annotation: { subject: 'urn:m#k', variable: 'k', property: 'OPB:00340', role: 'reader', source: { kind: 'sidecar' } },
})

/** Mounts the tab on reactive ports, as the dialog's ref holds them. */
function mountTab({ ports = [manual()], flagged = new Set(), connections = new Map(), isPlaced = false } = {}) {
  const list = reactive(ports)
  const quantityOf = vi.fn(() => 'amount')
  const wrapper = mountWithPrime(InstancePortsTab, {
    props: {
      ports: list,
      rows: [{ name: 'x' }, { name: 'k' }],
      flagged,
      connectionsOf: (port) => connections.get(port.label) ?? [],
      quantityOf,
      isPlaced,
    },
    global: { directives: { tooltip: recordingTooltip }, stubs: { AnnotationChips: true } },
    attachTo: document.body,
  })
  return { wrapper, list, quantityOf }
}

const rows = (wrapper) => wrapper.findAll('.ports-tab-body tbody tr')

describe('InstancePortsTab', () => {
  it('shows each port with whether it is connected, and a key', () => {
    const { wrapper } = mountTab({
      ports: [manual('flow'), manual('free')],
      connections: new Map([['flow', ['Heart']]]),
    })
    const [flow, free] = rows(wrapper)
    expect(flow.find('.port-status').classes()).toContain('port-status--connected')
    expect(flow.find('.port-status').attributes('data-tooltip')).toBe('Connected to Heart')
    expect(free.find('.port-status').classes()).toContain('port-status--free')
    expect(free.find('.port-status').attributes('data-tooltip')).toBe('Not connected')
    expect(flow.findComponent(PortVariableSelect).props()).toMatchObject({
      options: [{ name: 'x' }, { name: 'k' }],
      locked: false,
    })
    expect(wrapper.find('.ports-key').exists()).toBe(true)
    wrapper.unmount()
  })

  it('adds a blank port at the bottom, and deletes a port, in the ports given', async () => {
    const { wrapper, list } = mountTab({ ports: [manual('a'), manual('b')] })
    await wrapper.find('.add-port-row').trigger('click')
    await flushPromises()
    expect(list.at(-1)).toEqual({
      portType: 'general_ports',
      variables: [],
      label: '',
      multiportType: 'None',
      multiplyFactor: 1,
    })
    expect(rows(wrapper)).toHaveLength(3)
    await rows(wrapper)[0].find('button[aria-label="Delete port"]').trigger('click')
    expect(list.map((port) => port.label)).toEqual(['b', ''])
    wrapper.unmount()
  })

  it('offers to add the first port when there are none', async () => {
    const { wrapper, list } = mountTab({ ports: [] })
    expect(wrapper.find('.empty-state').text()).toContain('No ports defined for this instance.')
    await wrapper.find('.empty-state button').trigger('click')
    expect(list).toHaveLength(1)
    wrapper.unmount()
  })

  it('flags only the ports a save rejected, saying what they need', () => {
    const incomplete = manual('half', [])
    const later = manual('', ['x'])
    const { wrapper } = mountTab({ ports: [incomplete, later], flagged: reactive(new Set([incomplete])) })
    expect(wrapper.find('.ports-header').text()).toBe('1 port needs a label and at least one variable.')
    const [first, second] = rows(wrapper)
    expect(first.classes()).toContain('port-row--invalid')
    expect(second.classes()).not.toContain('port-row--invalid')
    wrapper.unmount()
  })

  it("shows an annotated port's chips, locked, and notes the manual ports it hides", () => {
    const { wrapper, quantityOf } = mountTab({ ports: [annotated(), manual()], isPlaced: true })
    const [ann, man] = rows(wrapper)
    expect(ann.findComponent(AnnotationChips).props()).toMatchObject({
      quantity: 'amount',
      variable: 'k',
      isPlaced: true,
    })
    expect(quantityOf).toHaveBeenCalled()
    expect(ann.find('button[aria-label="Multiport"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="manual-ports-hidden"]').exists()).toBe(true)
    expect(man.find('[data-test="hidden-port"]').exists()).toBe(true)
    expect(ann.find('[data-test="hidden-port"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
