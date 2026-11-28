// Spoken text with a map back to what is on screen. Speech is assembled piece by
// piece; a piece that came from something visible records its target, glue such
// as spaces and added periods does not.

export interface SpeechRange {
  start: number
  end: number
}

export interface SpeechSpan<T> extends SpeechRange {
  target: T
}

export interface MappedSpeech<T> {
  text: string
  spans: SpeechSpan<T>[]
}

export class SpeechBuilder<T> implements MappedSpeech<T> {
  text = ''
  readonly spans: SpeechSpan<T>[] = []

  add(piece: string, target?: T): void {
    if (!piece) return
    const start = this.text.length
    this.text += piece
    if (target !== undefined) this.spans.push({ start, end: this.text.length, target })
  }

  /** A single separating space, unless the text is empty or already ends in one. */
  space(): void {
    if (this.text && !this.text.endsWith(' ')) this.text += ' '
  }

  trimEnd(): void {
    this.text = this.text.trimEnd()
    const length = this.text.length
    while (this.spans.length && this.spans[this.spans.length - 1].start >= length) this.spans.pop()
    const last = this.spans[this.spans.length - 1]
    if (last && last.end > length) last.end = length
  }
}

/** Spans that overlap the range, in spoken order. */
export function spansIn<T>(speech: MappedSpeech<T>, range: SpeechRange): SpeechSpan<T>[] {
  return speech.spans.filter((span) => span.start < range.end && span.end > range.start)
}

/** Where a synthesized sentence sits in the request text. Sentences arrive in
 *  order as verbatim substrings, so search forward from the previous one. */
export function locateSentence(text: string, sentence: string, cursor: number): SpeechRange | null {
  if (!sentence) return null
  const start = text.indexOf(sentence, cursor)
  return start < 0 ? null : { start, end: start + sentence.length }
}
