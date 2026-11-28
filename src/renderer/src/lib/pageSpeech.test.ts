import { describe, expect, it } from 'vitest'
import type { PageWord } from '@shared/ipc'
import { pageSpeech, sentenceRects } from './pageSpeech'

const block = { id: 1, kind: 'text' as const, text: 'First one. Second\nends here.', x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.2 }
const words: PageWord[] = [
  { text: 'First', line: 0, bbox: [0.1, 0.1, 0.2, 0.15] },
  { text: 'one.', line: 0, bbox: [0.21, 0.1, 0.3, 0.15] },
  { text: 'Second', line: 0, bbox: [0.31, 0.1, 0.45, 0.15] },
  { text: 'ends', line: 1, bbox: [0.1, 0.15, 0.2, 0.2] },
  { text: 'here.', line: 1, bbox: [0.21, 0.15, 0.3, 0.2] },
  { text: 'Elsewhere', line: 2, bbox: [0.1, 0.5, 0.3, 0.55] },
]

describe('page speech', () => {
  it('highlights a sentence as one rectangle per line it touches', () => {
    const speech = pageSpeech([block], words)
    expect(speech.text).toBe('First one. Second ends here.')
    expect(sentenceRects(speech, { start: 0, end: 10 })).toEqual([[0.1, 0.1, 0.3, 0.15]])
    expect(sentenceRects(speech, { start: 11, end: 28 })).toEqual([[0.31, 0.1, 0.45, 0.15], [0.1, 0.15, 0.3, 0.2]])
  })

  it('falls back to the whole block when the word boxes do not spell its text', () => {
    for (const available of [[], words.slice(1)]) {
      const speech = pageSpeech([block], available)
      expect(speech.text).toBe('First one. Second ends here.')
      expect(sentenceRects(speech, { start: 0, end: 10 })).toEqual([[0.1, 0.1, 0.9, 0.2]])
    }
  })

  it('skips image blocks and blocks without text', () => {
    expect(pageSpeech([{ ...block, kind: 'image' }, { ...block, id: 2, text: ' ' }], words).text).toBe('')
  })
})
