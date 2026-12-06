/**
 * The CellDL viewer's annotations of a converted diagram's elements. bg2cellml is imported only dynamically, so it
 * loads when they are first needed.
 *
 * @param {Object} elements - The conversion's elements, by SVG id.
 * @returns {Promise<Object>} Viewer annotations by SVG id (bg2cellml's toViewerAnnotations).
 */
export async function viewerAnnotations(elements) {
  const { toViewerAnnotations } = await import('@physiomelinks/bg2cellml')
  return toViewerAnnotations(elements)
}
