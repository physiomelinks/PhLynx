/** The library's module annotations: each math's sidecar RDF text, saved, and its parse, cached. */

import { markRaw, ref, shallowReactive } from 'vue'

import { parseSidecar } from '../../services/annotations/sidecar'

/**
 * The annotations' state and actions, as the library store composes them.
 *
 * @param {import('vue').Ref<Map<string, string>>} availableMath - The library's math, which a sidecar is parsed
 *   against.
 * @returns {Object}
 */
export function createAnnotations(availableMath) {
  // mathRef -> the module's sidecar RDF text, saved as written. Its parse is a cache, never saved.
  const moduleAnnotations = ref(new Map())
  // mathRef -> { text, math, sidecar }. Non-reactive; annotationParses counts each math's filled entries, so the
  // sync accessor's readers recompute once that math's parse lands, and only theirs.
  const parsedModuleAnnotations = markRaw(new Map())
  // mathRef -> { text, math, promise, settled }
  const pendingAnnotationParses = new Map()
  const annotationParses = shallowReactive(new Map())
  // Maths whose parse has landed but whose readers are not told yet (see announceParses).
  const landedAnnotationParses = new Set()

  /**
   * Gets a math's sidecar RDF text.
   *
   * @param {string} mathRef
   * @returns {string|null}
   */
  function getModuleAnnotations(mathRef) {
    return moduleAnnotations.value.get(mathRef) ?? null
  }

  /**
   * Saves a math's sidecar RDF text, or removes it when the text is empty or null.
   *
   * @param {string} mathRef
   * @param {string|null} text
   */
  function setModuleAnnotations(mathRef, text) {
    if (typeof text === 'string' && text.trim()) moduleAnnotations.value.set(mathRef, text)
    else moduleAnnotations.value.delete(mathRef)
    parsedModuleAnnotations.delete(mathRef)
  }

  /**
   * Gets a parse cached for the sidecar and math as they are now.
   *
   * @param {string} mathRef
   * @returns {{ text: string, math: string|undefined, sidecar: Object }|null}
   */
  function currentAnnotationParse(mathRef) {
    const cached = parsedModuleAnnotations.get(mathRef)
    const isCurrent =
      cached && cached.text === moduleAnnotations.value.get(mathRef) && cached.math === availableMath.value.get(mathRef)
    return isCurrent ? cached : null
  }

  /**
   * Gets a math's parsed sidecar if ensureModuleAnnotations has parsed it for the current text and math.
   * Reactive: readers recompute when a parse lands.
   *
   * @param {string} mathRef
   * @returns {Object|null} From parseSidecar.
   */
  function getParsedModuleAnnotations(mathRef) {
    void annotationParses.get(mathRef)
    return currentAnnotationParse(mathRef)?.sidecar ?? null
  }

  /**
   * Tells the readers of the maths whose parses have landed, once no other parse is still running: parses started
   * together, as when a workspace or view loads every sidecar, then recompute what reads them once, not once each.
   */
  function announceParses() {
    if ([...pendingAnnotationParses.values()].some((pending) => !pending.settled)) return
    for (const mathRef of landedAnnotationParses)
      annotationParses.set(mathRef, (annotationParses.get(mathRef) ?? 0) + 1)
    landedAnnotationParses.clear()
  }

  /**
   * Parses a math's sidecar against its math and caches the result. A parse that a later edit makes stale is
   * returned to its caller but not cached.
   *
   * @param {string} mathRef
   * @returns {Promise<Object|null>} From parseSidecar, or null when the math has no sidecar.
   */
  async function ensureModuleAnnotations(mathRef) {
    const text = moduleAnnotations.value.get(mathRef)
    if (text === undefined) return null
    const math = availableMath.value.get(mathRef)
    const cached = currentAnnotationParse(mathRef)
    if (cached) return cached.sidecar

    const pending = pendingAnnotationParses.get(mathRef)
    if (pending?.text === text && pending.math === math) return pending.promise

    const entry = { text, math, promise: null, settled: false }
    const promise = parseSidecar(text, { mathRef, cellml: math }).then(
      (sidecar) => {
        entry.settled = true
        if (pendingAnnotationParses.get(mathRef) === entry) pendingAnnotationParses.delete(mathRef)
        if (moduleAnnotations.value.get(mathRef) === text && availableMath.value.get(mathRef) === math) {
          parsedModuleAnnotations.set(mathRef, { text, math, sidecar: markRaw(sidecar) })
          landedAnnotationParses.add(mathRef)
        }
        announceParses()
        return sidecar
      },
      (error) => {
        entry.settled = true
        announceParses()
        throw error
      },
    )
    entry.promise = promise
    pendingAnnotationParses.set(mathRef, entry)
    return promise
  }

  /** Forgets every sidecar and parse, as the library is emptied. */
  function resetAnnotations() {
    moduleAnnotations.value.clear()
    parsedModuleAnnotations.clear()
    pendingAnnotationParses.clear()
    landedAnnotationParses.clear()
    annotationParses.clear()
  }

  return {
    moduleAnnotations,
    getModuleAnnotations,
    setModuleAnnotations,
    getParsedModuleAnnotations,
    ensureModuleAnnotations,
    resetAnnotations,
  }
}
