import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DisplayMessage } from '../../state/readerStore'
import { MessageRow } from './ChatSidebar'

function render(content: string): string {
  const message: DisplayMessage = { key: 1, role: 'assistant', content, rawContent: content, ctx: '', isError: false }
  return renderToStaticMarkup(<MessageRow m={message} />)
}

describe('links in chat answers', () => {
  it('opens web and mail links outside the app', () => {
    expect(render('See [the paper](https://arxiv.org/abs/1706.03762).')).toContain(
      '<a href="https://arxiv.org/abs/1706.03762" target="_blank" rel="noreferrer">the paper</a>',
    )
    expect(render('Bare https://example.com/page link')).toContain('href="https://example.com/page" target="_blank"')
    expect(render('[Write](mailto:someone@example.com)')).toContain('href="mailto:someone@example.com" target="_blank"')
  })

  it('keeps footnote anchors and relative links inside the app', () => {
    const footnote = render('A claim.[^1]\n\n[^1]: The source.')
    expect(footnote).toContain('href="#user-content-fn-1"')
    expect(footnote).not.toContain('target="_blank"')
    expect(render('[local](notes.html)')).not.toContain('target="_blank"')
  })
})
