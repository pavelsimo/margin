import { useEffect, useLayoutEffect } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import PageViewer from '../components/reader/PageViewer'
import PageNav from '../components/reader/PageNav'
import ChatSidebar from '../components/chat/ChatSidebar'
import { usePanelResize } from '../hooks/usePanelResize'
import { resolvedChatPath } from '../lib/readerNavigation'
import { readerShortcut, type ReaderShortcutAction } from '../lib/readerShortcuts'
import { useReaderStore } from '../state/readerStore'
import { useUiStore } from '../state/uiStore'
import { ttsAvailable, useTtsStore } from '../state/ttsStore'

const CHAT_RESIZE = {
  cssVar: '--chat-width',
  storageKey: 'margin.chatWidth',
  min: 280,
  side: 'right',
  containerSelector: '.reader-body',
  max: (w: number) => Math.min(Math.round(w * 0.6), w - 360)
} as const

function NotReadyState() {
  const { doc } = useReaderStore()
  return (
    <div className="not-ready">
      {doc?.failed ? (
        <><span className="not-ready-title">This paper failed to process</span><span className="mono error-text">{doc.failMessage}</span></>
      ) : (
        <><span className="spinner" /><span className="not-ready-copy">Processing pages…</span></>
      )}
      <Link to="/" className="accent-link">Back to home</Link>
    </div>
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function runReaderShortcut(action: ReaderShortcutAction): void {
  const store = useReaderStore.getState()
  if (action === 'previous-page') store.prevPage()
  else if (action === 'next-page') store.nextPage()
  else if (action === 'zoom-in') store.zoomIn()
  else if (action === 'zoom-out') store.zoomOut()
  else if (action === 'stop-reading') useTtsStore.getState().stop()
  else if (store.selectedText.trim()) void store.readSelection()
}

export default function Reader() {
  const { docId, threadId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const store = useReaderStore()
  const { assistantOpen, documentOutlineOpen, pageLayout, pdfTheme, toggleAssistant, toggleDocumentOutline, togglePageLayout, togglePdfTheme } = useUiStore()
  const handleRef = usePanelResize(CHAT_RESIZE)

  useLayoutEffect(() => {
    const id = Number(docId)
    if (!Number.isInteger(id) || id <= 0) return
    const isNewRoute = location.pathname.endsWith('/new')
    const requestedThreadId = isNewRoute ? null : threadId ? Number(threadId) : undefined
    const state = useReaderStore.getState()
    if (isNewRoute && state.activeThreadId) store.startNewChat(id)
    if (
      requestedThreadId !== null &&
      requestedThreadId !== undefined &&
      state.documentId === id &&
      state.activeThreadId === requestedThreadId &&
      state.doc
    ) return
    let cancelled = false
    void store.loadReader(id, requestedThreadId).then(() => {
      if (cancelled || requestedThreadId !== undefined) return
      const resolved = resolvedChatPath(location.pathname, id, useReaderStore.getState())
      if (resolved) navigate(resolved, { replace: true })
    })
    return () => {
      cancelled = true
      store.cancelReaderLoad()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, threadId, location.key, navigate])

  useEffect(() => {
    const id = Number(docId)
    // A new thread gets its URL after the first user turn is persisted. Explicit
    // history routes stay authoritative while their asynchronous load completes.
    if (location.pathname !== `/read/${id}/new`) return
    const expected = resolvedChatPath(location.pathname, id, useReaderStore.getState())
    if (expected) navigate(expected, { replace: true })
  }, [docId, location.pathname, navigate, store.activeThreadId, store.documentId])

  useEffect(() => {
    const id = Number(docId)
    const onKeyDown = (event: KeyboardEvent) => {
      const state = useReaderStore.getState()
      const tts = useTtsStore.getState()
      const action = readerShortcut(event, {
        speech: !ttsAvailable(tts.status) ? 'off' : tts.activeSource ? 'active' : 'idle',
        ready: Number.isInteger(id) && state.documentId === id && state.doc?.ready === true,
        editable: isEditableTarget(event.target),
        modalOpen: document.querySelector('[aria-modal="true"]') !== null,
      })
      if (!action) return
      event.preventDefault()
      runReaderShortcut(action)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [docId])

  // Speech belongs to the open paper: stop it when switching papers or leaving the reader.
  useEffect(() => () => useTtsStore.getState().stop(), [docId])

  const loaded = store.doc && store.documentId === Number(docId)

  return (
    <section className="route-page reader-route">
      <header className="route-header reader-route-header">
        <div className="reader-heading">
          <span className="route-eyebrow">Paper</span>
          <h1 title={store.doc?.title}>{store.doc?.title || 'Loading paper…'}</h1>
        </div>
        <div className="reader-header-actions">
          <button
            className={`route-icon-button ${documentOutlineOpen ? 'active' : ''}`}
            onClick={toggleDocumentOutline}
            title={documentOutlineOpen ? 'Show paper library' : 'Show document outline'}
            aria-label={documentOutlineOpen ? 'Show paper library' : 'Show document outline'}
            aria-pressed={documentOutlineOpen}
          >
            <Icon name="outline" />
          </button>
          <button
            className={`route-icon-button ${pageLayout === 'continuous' ? 'active' : ''}`}
            onClick={togglePageLayout}
            title={pageLayout === 'continuous' ? 'Show one page at a time' : 'Scroll pages continuously'}
            aria-label={pageLayout === 'continuous' ? 'Show one page at a time' : 'Scroll pages continuously'}
            aria-pressed={pageLayout === 'continuous'}
          >
            <Icon name="scroll" />
          </button>
          <button
            className={`route-icon-button ${pdfTheme === 'dark' ? 'active' : ''}`}
            onClick={togglePdfTheme}
            title={pdfTheme === 'dark' ? 'Use light PDF view' : 'Use dark PDF view'}
            aria-label={pdfTheme === 'dark' ? 'Use light PDF view' : 'Use dark PDF view'}
            aria-pressed={pdfTheme === 'dark'}
          >
            <Icon name={pdfTheme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <button className={`route-icon-button ${assistantOpen ? 'active' : ''}`} onClick={toggleAssistant} title="Toggle assistant" aria-label="Toggle assistant" aria-pressed={assistantOpen}>
            <Icon name={assistantOpen ? 'assistant-open' : 'assistant'} />
          </button>
        </div>
      </header>
      {loaded && store.doc!.scanned && <div className="scanned-notice">This PDF has little or no text layer (it may be scanned), so block selection and answers will be limited.</div>}
      {!loaded ? (
        <div className="not-ready"><span className="spinner" /></div>
      ) : store.doc!.ready ? (
        <div className="reader-body">
          <div className="reader-viewer-wrap"><PageViewer /><PageNav /></div>
          {assistantOpen && <><div ref={handleRef} className="panel-resize-handle chat-resize-handle" /><ChatSidebar /></>}
        </div>
      ) : <NotReadyState />}
    </section>
  )
}
