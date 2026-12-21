import { createPinia, setActivePinia } from 'pinia'
import { computed, nextTick, watchEffect } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'

import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { readToy } from '../helpers/toy/toyModel.js'

const MATH_REF = 'pool.cellml:pool'
const SIDECAR = readToy('pool.ttl')
const MATH = readToy('pool.cellml')

describe('libraryStore module annotations', () => {
  let library

  beforeEach(() => {
    setActivePinia(createPinia())
    library = useLibraryStore()
    library.addMath(MATH_REF, MATH)
  })

  it('keeps the sidecar text as written and removes it on empty text', () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    expect(library.getModuleAnnotations(MATH_REF)).toBe(SIDECAR)

    library.setModuleAnnotations(MATH_REF, '  ')
    expect(library.getModuleAnnotations(MATH_REF)).toBeNull()
  })

  it('round trips the raw text through getState and loadState, next to mathLayouts', () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    const state = JSON.parse(JSON.stringify(library.getState()))
    expect(state.moduleAnnotations).toEqual([[MATH_REF, SIDECAR]])

    setActivePinia(createPinia())
    const fresh = useLibraryStore()
    fresh.loadState(state)
    expect(fresh.getModuleAnnotations(MATH_REF)).toBe(SIDECAR)
    expect(fresh.getState()).toEqual(state)
  })

  it('saves no moduleAnnotations field without sidecars, and loads a library without one', () => {
    expect(library.getState()).not.toHaveProperty('moduleAnnotations')

    library.loadState({ availableMath: [[MATH_REF, MATH]] })
    expect(library.moduleAnnotations.size).toBe(0)
  })

  it('skips saved entries that are not text', () => {
    library.loadState({
      moduleAnnotations: [
        ['a:b', { bogus: true }],
        [MATH_REF, SIDECAR],
      ],
    })
    expect([...library.moduleAnnotations.keys()]).toEqual([MATH_REF])
  })

  it('loads the rest of a library whose moduleAnnotations field is malformed', () => {
    library.loadState({ availableMath: [[MATH_REF, MATH]], moduleAnnotations: { [MATH_REF]: SIDECAR } })
    expect(library.availableMath.has(MATH_REF)).toBe(true)
    expect(library.moduleAnnotations.size).toBe(0)

    library.loadState({ moduleAnnotations: [null, 'text', [MATH_REF, SIDECAR]] })
    expect([...library.moduleAnnotations.keys()]).toEqual([MATH_REF])
  })

  it('parses on ensure, caches the parse, and serves it from the sync accessor', async () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    const parsed = computed(() => library.getParsedModuleAnnotations(MATH_REF))
    expect(parsed.value).toBeNull()

    const sidecar = await library.ensureModuleAnnotations(MATH_REF)
    expect(sidecar.warnings).toEqual([])
    expect(sidecar.variables.map((entry) => entry.variable).sort()).toEqual(['area', 'c_A', 'v_A', 'volume'])
    expect(parsed.value).toBe(sidecar)
    expect(await library.ensureModuleAnnotations(MATH_REF)).toBe(sidecar)
  })

  it('shares one parse between concurrent callers', async () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    const [a, b] = await Promise.all([
      library.ensureModuleAnnotations(MATH_REF),
      library.ensureModuleAnnotations(MATH_REF),
    ])
    expect(a).toBe(b)
  })

  it('tells a reader once for parses started together, and only for the maths it read', async () => {
    const PORTER = 'porter.cellml:porter'
    library.addMath(PORTER, readToy('porter.cellml'))
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    library.setModuleAnnotations(PORTER, readToy('porter.ttl'))
    let both = 0
    let porterOnly = 0
    watchEffect(() => {
      both++
      library.getParsedModuleAnnotations(MATH_REF)
      library.getParsedModuleAnnotations(PORTER)
    })
    watchEffect(() => {
      porterOnly++
      library.getParsedModuleAnnotations(PORTER)
    })

    await Promise.all([library.ensureModuleAnnotations(MATH_REF), library.ensureModuleAnnotations(PORTER)])
    await nextTick()
    expect([both, porterOnly]).toEqual([2, 2])

    library.setModuleAnnotations(MATH_REF, `${SIDECAR}\n# edited\n`)
    await library.ensureModuleAnnotations(MATH_REF)
    await nextTick()
    expect(both).toBe(4)
    expect(porterOnly).toBe(2)
  })

  it('returns null for math without a sidecar', async () => {
    expect(await library.ensureModuleAnnotations(MATH_REF)).toBeNull()
    expect(library.getParsedModuleAnnotations(MATH_REF)).toBeNull()
  })

  it('does not cache a parse the text changed under', async () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    const pending = library.ensureModuleAnnotations(MATH_REF)
    library.setModuleAnnotations(MATH_REF, `${SIDECAR}\n# edited\n`)
    await pending
    expect(library.getParsedModuleAnnotations(MATH_REF)).toBeNull()

    const reparsed = await library.ensureModuleAnnotations(MATH_REF)
    expect(library.getParsedModuleAnnotations(MATH_REF)).toBe(reparsed)
  })

  it('drops the cached parse when the math changes', async () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    await library.ensureModuleAnnotations(MATH_REF)
    library.addMath(
      MATH_REF,
      MATH.replace('</component>', '<variable name="extra" units="dimensionless"/></component>')
    )
    expect(library.getParsedModuleAnnotations(MATH_REF)).toBeNull()
  })

  it('removes the sidecar with its math, and getMathEntry/restoreMathEntry carry it', () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    const entry = library.getMathEntry(MATH_REF)
    expect(entry.annotations).toBe(SIDECAR)

    library.removeMath(MATH_REF)
    expect(library.getModuleAnnotations(MATH_REF)).toBeNull()

    library.restoreMathEntry(MATH_REF, entry)
    expect(library.getModuleAnnotations(MATH_REF)).toBe(SIDECAR)
  })

  it('clears sidecars on resetState via loadState', () => {
    library.setModuleAnnotations(MATH_REF, SIDECAR)
    library.loadState({})
    expect(library.getModuleAnnotations(MATH_REF)).toBeNull()
  })
})

describe('libraryStore declined suggestions', () => {
  let library

  beforeEach(() => {
    setActivePinia(createPinia())
    library = useLibraryStore()
    library.addMath(MATH_REF, MATH)
  })

  it('adds to what a math declined, and forgets it on asking', () => {
    library.declineSuggestions(MATH_REF, ['v', 'q'])
    library.declineSuggestions(MATH_REF, ['q'], true)
    expect(library.getDeclinedSuggestions(MATH_REF)).toEqual({ names: new Set(['q', 'v']), kind: true })

    library.forgetDeclinedSuggestions(MATH_REF)
    expect(library.getDeclinedSuggestions(MATH_REF)).toEqual({ names: new Set(), kind: false })
  })

  it('round trips through getState and loadState, and goes with its math', () => {
    expect(library.getState()).not.toHaveProperty('declinedSuggestions')
    library.declineSuggestions(MATH_REF, ['v'])
    const state = JSON.parse(JSON.stringify(library.getState()))

    setActivePinia(createPinia())
    const reloaded = useLibraryStore()
    reloaded.loadState(state)
    expect(reloaded.getDeclinedSuggestions(MATH_REF).names).toEqual(new Set(['v']))

    reloaded.removeMath(MATH_REF)
    expect(reloaded.getDeclinedSuggestions(MATH_REF).names.size).toBe(0)
  })
})
