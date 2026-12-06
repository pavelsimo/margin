import { useEffect, useRef } from 'react'
import { MODE_LABELS, type Mode } from '@shared/constants'
import { useReaderStore } from '../../state/readerStore'
import { useUiStore } from '../../state/uiStore'
import { ttsAvailable, useTtsStore } from '../../state/ttsStore'
import { sentenceRects } from '../../lib/pageSpeech'
import { useBlockSelection } from '../../hooks/useBlockSelection'

const NONE: number[] = []

function pct(value: number): string {
  return `${(value * 100).toFixed(2)}%`
}

function SelectionToolbar() {
  const store = useReaderStore()
  const setAssistantOpen = useUiStore((state) => state.setAssistantOpen)
  const tts = useTtsStore()
  const reading = tts.activeSource === 'selection'
  // Regions and figures have no text to read.
  const canRead = ttsAvailable(tts.status) && Boolean(store.selectedText.trim())
  const hasRegion = store.selectedRegion.length === 4
  const blocks = store.pageData[store.selectionPage]?.blocks ?? []
  const selected = blocks.filter((b) => store.selectedBlockIds.includes(b.id))
  const left = hasRegion ? store.selectedRegion[0] : selected.length ? Math.min(...selected.map((b) => b.x0)) : 0
  const top = hasRegion ? store.selectedRegion[1] : selected.length ? Math.min(...selected.map((b) => b.y0)) : 0
  return (
    <div
      className="reader-selection-toolbar"
      style={{ left: pct(left), top: pct(top) }}
      onClick={(e) => e.stopPropagation()}
    >
      {hasRegion ? (
        <span className="sel-info">Region · page {store.selectedRegionPage}</span>
      ) : (
        store.selectedBlockIds.length > 1 && <span className="sel-info">{store.selectedBlockIds.length} blocks</span>
      )}
      <button className="ask-btn" onClick={() => { store.askSelection(); setAssistantOpen(true) }}>
        ✦ Ask
      </button>
      <span className="divider" />
      {(['explain', 'summarize', 'eli12'] as Mode[]).map((mode) => (
        <button key={mode} className="mode-btn" onClick={() => { store.runMode(mode); setAssistantOpen(true) }}>
          {MODE_LABELS[mode]}
        </button>
      ))}
      {canRead && (
        <>
          <span className="divider" />
          <button
            className="mode-btn"
            aria-pressed={reading}
            onClick={() => (reading ? tts.stop() : void store.readSelection())}
          >
            {reading ? 'Stop reading' : 'Read aloud'}
          </button>
        </>
      )}
    </div>
  )
}

// One page: its image with the block, selection and read-aloud overlays on top.
// The box keeps the page's proportions before the image arrives, and an
// inactive page (far from view in continuous layout) stays an empty box.
export default function PdfPage({ number, width, active }: { number: number; width: number; active: boolean }) {
  const pageRef = useRef<HTMLDivElement>(null)
  useBlockSelection(pageRef, number)
  const documentId = useReaderStore((state) => state.documentId)
  const size = useReaderStore((state) => state.doc?.pages[number - 1])
  const data = useReaderStore((state) => state.pageData[number])
  const loadPage = useReaderStore((state) => state.loadPage)
  const selectBlock = useReaderStore((state) => state.selectBlock)
  const clearSelection = useReaderStore((state) => state.clearSelection)
  const selectedBlockIds = useReaderStore((state) => (state.selectionPage === number ? state.selectedBlockIds : NONE))
  const selectedRegion = useReaderStore((state) => (state.selectionPage === number ? state.selectedRegion : NONE))
  // What read aloud is speaking, while it is on this page.
  const speechMap = useReaderStore((state) => (state.speechPage === number ? state.speechMap : null))
  const spokenSentence = useTtsStore((state) => (state.activeSource === 'selection' ? state.sentence : null))
  const pdfTheme = useUiStore((state) => state.pdfTheme)

  useEffect(() => {
    if (active && !data) void loadPage(number)
  }, [active, data, documentId, loadPage, number])

  const hasRegion = selectedRegion.length === 4
  const hasSelection = selectedBlockIds.length > 0 || hasRegion
  const spokenRects = spokenSentence && speechMap ? sentenceRects(speechMap, spokenSentence) : []

  return (
    <div
      ref={pageRef}
      className={`reader-pdf-page ${pdfTheme === 'dark' ? 'pdf-dark' : ''}`}
      data-page={number}
      style={{ width, aspectRatio: size ? `${size.width} / ${size.height}` : undefined }}
      onClick={clearSelection}
    >
      {active && data && (
        <>
          <img src={data.imageUrl} draggable={false} alt="" />
          {data.blocks.map((b) => (
            <div
              key={b.id}
              className={`reader-block ${selectedBlockIds.includes(b.id) ? 'selected' : ''}`}
              data-block-id={b.id}
              data-block-kind={b.kind}
              style={{
                left: pct(b.x0),
                top: pct(b.y0),
                width: pct(b.x1 - b.x0),
                height: pct(b.y1 - b.y0),
              }}
              onClick={(e) => {
                e.stopPropagation()
                selectBlock(number, b.id, { ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey })
              }}
            />
          ))}
        </>
      )}
      {hasRegion && (
        <div
          className="region-highlight"
          style={{
            left: pct(selectedRegion[0]),
            top: pct(selectedRegion[1]),
            width: pct(selectedRegion[2] - selectedRegion[0]),
            height: pct(selectedRegion[3] - selectedRegion[1]),
          }}
        />
      )}
      {spokenRects.map(([x0, y0, x1, y1], index) => (
        <div
          key={index}
          className="reader-speech-highlight"
          style={{ left: pct(x0), top: pct(y0), width: pct(x1 - x0), height: pct(y1 - y0) }}
        />
      ))}
      <div className="reader-selection-marquee" />
      {hasSelection && <SelectionToolbar />}
    </div>
  )
}
