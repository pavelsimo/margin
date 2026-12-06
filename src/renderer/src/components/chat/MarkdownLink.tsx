import type { AnchorHTMLAttributes, MouseEvent } from 'react'

const EXTERNAL_LINK = /^(https?|mailto):/i

// Links in an answer. The app is a hash-routed SPA that blocks navigation, so
// web links open in the system browser (a new-window request the main process
// forwards) and footnote anchors scroll within the answer instead of changing
// the route.
export default function MarkdownLink({ href = '', children, node: _node, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) {
  if (EXTERNAL_LINK.test(href)) {
    return <a {...props} href={href} target="_blank" rel="noreferrer">{children}</a>
  }
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    if (!href.startsWith('#') || href.length < 2) return
    const root = event.currentTarget.closest('.chat-md')
    root?.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  return <a {...props} href={href} onClick={onClick}>{children}</a>
}
