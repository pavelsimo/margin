import { describe, expect, it } from 'vitest'
import { blocksToSpeech, speakMath, textLines } from './speechText'

const speak = (...blocks: string[]) => blocksToSpeech(blocks.map((block) => textLines(block)))

describe('PDF blocks as speech', () => {
  it('re-joins hyphenated words and unwraps hard line breaks', () => {
    expect(speak('The dominant sequence trans-\nduction models are based on\nrecurrent networks.').text)
      .toBe('The dominant sequence transduction models are based on recurrent networks.')
  })

  it('keeps real hyphens and separates blocks with a sentence break', () => {
    expect(speak('3 Model Architecture', 'Self-\nAttention is state-of-the-art.', '', 'Next block').text)
      .toBe('3 Model Architecture. Self-Attention is state-of-the-art. Next block.')
  })

  it('maps each spoken word back to its target, across a re-joined line break', () => {
    const speech = blocksToSpeech([
      [[{ text: 'A', target: 1 }, { text: 'trans-', target: 2 }], [{ text: 'duction', target: 3 }]],
      [[{ text: 'Next', target: 4 }]],
    ])
    expect(speech.text).toBe('A transduction. Next.')
    expect(speech.spans.map((span) => [speech.text.slice(span.start, span.end), span.target]))
      .toEqual([['A', 1], ['trans', 2], ['duction', 3], ['Next', 4]])
  })
})

describe('math as speech', () => {
  it('reads short symbol-free math and replaces the rest', () => {
    expect(speakMath(' x ')).toBe('x')
    expect(speakMath('\\frac{1}{2}')).toBe('formula')
  })
})
