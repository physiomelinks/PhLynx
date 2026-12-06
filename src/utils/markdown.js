/**
 * A markdown-it plugin that opens every link in a new tab, without giving the opened page a handle on this one.
 *
 * @param {import('markdown-it').default} md
 */
export function externalLinks(md) {
  const renderToken = (tokens, idx, options, env, self) => self.renderToken(tokens, idx, options)
  const defaultLinkOpen = md.renderer.rules.link_open || renderToken

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet('target', '_blank')
    tokens[idx].attrSet('rel', 'noopener noreferrer')
    return defaultLinkOpen(tokens, idx, options, env, self)
  }
}
