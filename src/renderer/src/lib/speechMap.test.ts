import { describe, expect, it } from 'vitest'
import { SpeechBuilder, locateSentence, spansIn } from './speechMap'

describe('speech map', () => {
  it('records spans for mapped pieces and none for glue', () => {
    const speech = new SpeechBuilder<string>()
    speech.add('Hello', 'a')
    speech.space()
    speech.space()
    speech.add('world', 'b')
    speech.add('.')
    expect(speech.text).toBe('Hello world.')
    expect(speech.spans).toEqual([{ start: 0, end: 5, target: 'a' }, { start: 6, end: 11, target: 'b' }])
  })

  it('clips spans when trailing whitespace is trimmed', () => {
    const speech = new SpeechBuilder<string>()
    speech.add('Heading  ', 'a')
    speech.add(' ', 'b')
    speech.trimEnd()
    expect(speech.text).toBe('Heading')
    expect(speech.spans).toEqual([{ start: 0, end: 7, target: 'a' }])
  })

  it('finds the spans a sentence overlaps', () => {
    const speech = new SpeechBuilder<string>()
    speech.add('One.', 'a')
    speech.space()
    speech.add('Two', 'b')
    speech.space()
    speech.add('three.', 'c')
    expect(spansIn(speech, { start: 5, end: 15 }).map((span) => span.target)).toEqual(['b', 'c'])
    expect(spansIn(speech, { start: 4, end: 5 })).toEqual([])
  })

  it('locates repeated sentences in order and reports a missing one', () => {
    const text = 'Yes. No. Yes.'
    const first = locateSentence(text, 'Yes.', 0)
    expect(first).toEqual({ start: 0, end: 4 })
    expect(locateSentence(text, 'Yes.', first!.end)).toEqual({ start: 9, end: 13 })
    expect(locateSentence(text, 'Maybe.', 0)).toBeNull()
    expect(locateSentence(text, '', 0)).toBeNull()
  })
})
