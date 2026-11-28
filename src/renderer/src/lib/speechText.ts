// Turn on-screen text into something worth listening to: PDF blocks carry hard
// line breaks and hyphenation, chat answers carry Markdown and LaTeX (see
// domSpeech.ts). Both keep a map back to the screen so the sentence being read
// can be highlighted.

import { SpeechBuilder, type MappedSpeech } from './speechMap'

const ENDS_SENTENCE = /[.!?:;…]["')\]]*$/

export function endsSentence(text: string): boolean {
  return ENDS_SENTENCE.test(text)
}

export interface SpeechWord<T> {
  text: string
  target?: T
}

// One block is a list of lines, one line a list of words.
export type SpeechBlock<T> = SpeechWord<T>[][]

/** Block text as extracted from the PDF (one line per row) as lines of words. */
export function textLines<T>(text: string, target?: T): SpeechBlock<T> {
  return text
    .split('\n')
    .map((line) => line.split(/\s+/).filter(Boolean).map((word) => ({ text: word, target })))
    .filter((line) => line.length)
}

/** Selected PDF blocks as continuous prose. */
export function blocksToSpeech<T>(blocks: SpeechBlock<T>[]): MappedSpeech<T> {
  const speech = new SpeechBuilder<T>()
  for (const block of blocks) {
    const lines = block.filter((line) => line.length)
    if (!lines.length) continue
    speech.space()
    const blockStart = speech.text.length
    lines.forEach((line, lineIndex) => {
      line.forEach((word, wordIndex) => {
        const next = wordIndex === line.length - 1 ? lines[lineIndex + 1]?.[0].text : undefined
        if (next !== undefined && /\p{L}-$/u.test(word.text) && /^\p{Ll}/u.test(next)) {
          speech.add(word.text.slice(0, -1), word.target) // re-join words hyphenated across lines
        } else if (next !== undefined && /\p{L}-$/u.test(word.text) && /^\p{Lu}/u.test(next)) {
          speech.add(word.text, word.target) // a compound like Self-Attention keeps its hyphen
        } else {
          speech.add(word.text, word.target)
          speech.space()
        }
      })
    })
    speech.trimEnd()
    // headings and captions get a pause before the next block
    if (!endsSentence(speech.text.slice(blockStart))) speech.add('.')
  }
  return speech
}

// Short symbol-free math like $x$ or $n$ reads fine; anything else would be spelled out as markup.
export function speakMath(inner: string): string {
  const trimmed = inner.trim()
  return /^[\p{L}\p{N} ]{1,12}$/u.test(trimmed) ? trimmed : 'formula'
}
