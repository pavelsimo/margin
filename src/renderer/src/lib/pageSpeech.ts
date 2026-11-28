// Selected PDF blocks as speech that maps back to rectangles on the page image,
// so the sentence being read can be highlighted line by line.

import type { PageWord } from '@shared/ipc'
import type { BlockRow } from '@shared/models'
import { spansIn, type MappedSpeech, type SpeechRange } from './speechMap'
import { blocksToSpeech, textLines, type SpeechBlock } from './speechText'

type BBox = [number, number, number, number] // 0-1 page fractions

// A box to highlight. Boxes sharing a line key merge into one rectangle.
export interface SpeechRect {
  line: string
  bbox: BBox
}

type PageBlock = Pick<BlockRow, 'id' | 'kind' | 'text' | 'x0' | 'y0' | 'x1' | 'y1'>

const EDGE_TOLERANCE = 0.002

function wordsInside(block: PageBlock, words: PageWord[]): PageWord[] {
  return words.filter(({ bbox }) => {
    const x = (bbox[0] + bbox[2]) / 2
    const y = (bbox[1] + bbox[3]) / 2
    return x >= block.x0 - EDGE_TOLERANCE && x <= block.x1 + EDGE_TOLERANCE
      && y >= block.y0 - EDGE_TOLERANCE && y <= block.y1 + EDGE_TOLERANCE
  })
}

function blockLines(block: PageBlock, words: PageWord[]): SpeechBlock<SpeechRect> {
  const inside = wordsInside(block, words)
  // Word boxes are only trusted when they spell out exactly the block's text.
  // Otherwise (a table from an older ingest, overlapping blocks, no text layer
  // data) the whole block is highlighted instead.
  if (!inside.length || inside.map((word) => word.text).join('') !== block.text.replace(/\s+/g, '')) {
    return textLines(block.text.trim(), { line: `block:${block.id}`, bbox: [block.x0, block.y0, block.x1, block.y1] })
  }
  const lines: SpeechBlock<SpeechRect> = []
  let current = -1
  for (const word of inside) {
    if (word.line !== current) {
      current = word.line
      lines.push([])
    }
    lines[lines.length - 1].push({ text: word.text, target: { line: `line:${word.line}`, bbox: word.bbox } })
  }
  return lines
}

/** Speech for the given blocks, in order; mirrors selectionText's choice of blocks. */
export function pageSpeech(blocks: PageBlock[], words: PageWord[]): MappedSpeech<SpeechRect> {
  return blocksToSpeech(
    blocks
      .filter((block) => block.kind !== 'image' && block.text.trim())
      .map((block) => blockLines(block, words)),
  )
}

/** One rectangle per page line touched by the sentence. */
export function sentenceRects(speech: MappedSpeech<SpeechRect>, sentence: SpeechRange): BBox[] {
  const byLine = new Map<string, BBox>()
  for (const { target } of spansIn(speech, sentence)) {
    const merged = byLine.get(target.line)
    if (!merged) {
      byLine.set(target.line, [...target.bbox])
      continue
    }
    merged[0] = Math.min(merged[0], target.bbox[0])
    merged[1] = Math.min(merged[1], target.bbox[1])
    merged[2] = Math.max(merged[2], target.bbox[2])
    merged[3] = Math.max(merged[3], target.bbox[3])
  }
  return [...byLine.values()]
}
