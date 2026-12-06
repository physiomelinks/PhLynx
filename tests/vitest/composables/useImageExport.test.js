import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const screenshot = vi.hoisted(() => ({ capture: vi.fn(), error: null }))
vi.mock('../../../src/composables/useScreenshot', async () => {
  const { ref } = await import('vue')
  screenshot.error = ref(null)
  return { useScreenshot: () => ({ capture: screenshot.capture, error: screenshot.error }) }
})
vi.mock('../../../src/utils/notify', () => ({ notify: { error: vi.fn() } }))

import { useImageExport } from '../../../src/composables/useImageExport.js'
import { notify } from '../../../src/utils/notify'

function setUp({ format = 'png', warnings = false } = {}) {
  const node = { id: 'n', selected: true }
  const edge = { id: 'e', selected: true }
  const root = document.createElement('div')
  const viewport = ref({ x: 1, y: 2, zoom: 1 })
  const exporter = useImageExport({
    getSelectedNodes: ref([node]),
    getSelectedEdges: ref([edge]),
    appSettings: { imageExportFormat: format, imageExportWarnings: warnings },
    vueFlowRef: ref(root),
    viewport,
  })
  return { ...exporter, node, edge, root, viewport }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('requestAnimationFrame', (callback) => setTimeout(callback))
  screenshot.error.value = null
})

describe('useImageExport', () => {
  it('names the format in its title', () => {
    expect(setUp({ format: 'jpg' }).imageExportTitle.value).toBe(
      'Export image (JPG); format and warnings are in Settings',
    )
  })

  it('captures the diagram with nothing selected and its edit buttons hidden, then puts both back', async () => {
    const { doImageExport, node, edge, root, viewport } = setUp()
    screenshot.capture.mockImplementation(async (element) => {
      expect(node.selected).toBe(false)
      expect(edge.selected).toBe(false)
      expect([...element.classList]).toEqual(['image-export', 'image-export--no-warnings'])
    })
    await doImageExport()
    expect(screenshot.capture).toHaveBeenCalledWith(root, {
      format: 'png',
      viewport: viewport.value,
      includeWarnings: false,
      shouldDownload: true,
    })
    expect(node.selected).toBe(true)
    expect(edge.selected).toBe(true)
    expect(root.classList.length).toBe(0)
  })

  it('keeps warning badges where Settings asks for them', async () => {
    const { doImageExport } = setUp({ warnings: true })
    screenshot.capture.mockImplementation(async (element) => {
      expect(element.classList.contains('image-export--no-warnings')).toBe(false)
    })
    await doImageExport()
    expect(screenshot.capture).toHaveBeenCalledOnce()
  })

  it('says what went wrong with the screenshot, or the export', async () => {
    const { doImageExport, exportImageOf, root } = setUp()
    screenshot.capture.mockImplementation(async () => {
      screenshot.error.value = new Error('No canvas')
    })
    await doImageExport()
    expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ title: 'Screenshot error' }))
    screenshot.capture.mockRejectedValue(new Error('Broken'))
    await exportImageOf({ root, viewport: {} })
    expect(notify.error).toHaveBeenLastCalledWith({ title: 'Image export failed', message: 'Broken' })
  })
})
