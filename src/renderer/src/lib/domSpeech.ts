// A rendered chat answer as speech. Reading the DOM rather than the Markdown
// source means every spoken word maps to the node that shows it, so the
// sentence being read can be highlighted in place. Code and equations are
// replaced by short placeholders that map to their element.

import { SpeechBuilder, spansIn, type MappedSpeech, type SpeechRange } from './speechMap'
import { endsSentence, speakMath } from './speechText'

// A text node (spoken verbatim, so span offsets are node offsets) or an element
// spoken as a placeholder.
export type DomTarget = Text | Element

const BLOCK_TAGS = new Set([
  'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'HR',
])
const SKIPPED_TAGS = new Set(['INPUT', 'SCRIPT', 'STYLE'])

/** Close the current sentence so the next block starts a new one. */
function breakBlock(speech: SpeechBuilder<DomTarget>): void {
  speech.trimEnd()
  if (!speech.text) return
  if (!endsSentence(speech.text)) speech.add('.')
  speech.space()
}

function walk(node: Node, speech: SpeechBuilder<DomTarget>): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const data = (node as Text).data
    // Whitespace becomes spaces one for one: offsets stay aligned with the node,
    // and no newline is left for the synthesizer to treat as a sentence end.
    if (data.trim()) speech.add(data.replace(/\s/g, ' '), node as Text)
    else speech.space()
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const element = node as Element
  const tag = element.tagName
  if (SKIPPED_TAGS.has(tag)) return
  if (tag === 'PRE') {
    breakBlock(speech)
    speech.add('Code block omitted.', element)
    speech.space()
    return
  }
  if (element.classList.contains('katex-display')) {
    speech.space()
    speech.add('equation', element)
    return
  }
  if (element.classList.contains('katex')) {
    const spoken = speakMath(element.querySelector('annotation')?.textContent ?? '')
    if (spoken === 'formula') speech.space()
    speech.add(spoken, element)
    return
  }
  if (tag === 'A' && /^https?:\/\/\S+$/.test(element.textContent?.trim() ?? '')) {
    speech.add('link', element)
    return
  }
  if (tag === 'IMG') {
    speech.add(element.getAttribute('alt') ?? '', element)
    return
  }
  if (tag === 'BR') {
    speech.space()
    return
  }
  const block = BLOCK_TAGS.has(tag)
  if (block) breakBlock(speech)
  for (const child of element.childNodes) walk(child, speech)
  if (block) breakBlock(speech)
  else if ((tag === 'TD' || tag === 'TH') && element.nextElementSibling) {
    speech.trimEnd()
    speech.add(', ')
  }
}

export function collectSpeech(root: Element): MappedSpeech<DomTarget> {
  const speech = new SpeechBuilder<DomTarget>()
  for (const child of root.childNodes) walk(child, speech)
  speech.trimEnd()
  return speech
}

/** The DOM range showing a spoken sentence, or null when nothing visible maps to it. */
export function sentenceRange(speech: MappedSpeech<DomTarget>, sentence: SpeechRange): Range | null {
  const spans = spansIn(speech, sentence)
  if (!spans.length) return null
  const first = spans[0]
  const last = spans[spans.length - 1]
  const range = document.createRange()
  if (first.target instanceof Text) range.setStart(first.target, Math.max(0, sentence.start - first.start))
  else range.setStartBefore(first.target)
  if (last.target instanceof Text) range.setEnd(last.target, Math.min(last.target.length, sentence.end - last.start))
  else range.setEndAfter(last.target)
  return range
}
