import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BASE_PAGE_WIDTH } from '@shared/constants'
import { useReaderStore } from '../../state/readerStore'
import { useUiStore } from '../../state/uiStore'
import { openingZoomForWidth } from '../../lib/zoom'
import PdfPage from './PdfPage'

// Space left above a page that navigation scrolls to.
const JUMP_GAP = 16

function pageElement(viewer: HTMLElement, number: number): HTMLElement | null {
  return viewer.querySelector<HTMLElement>(`.reader-pdf-page[data-page="${number}"]`)
}

export default function PageViewer() {
  const documentId = useReaderStore((state) => state.documentId)
  const pageCount = useReaderStore((state) => state.doc?.pageCount ?? 0)
  const currentPage = useReaderStore((state) => state.currentPage)
  const pageJump = useReaderStore((state) => state.pageJump)
  const zoom = useReaderStore((state) => state.zoom)
  const setZoom = useReaderStore((state) => state.setZoom)
  const continuous = useUiStore((state) => state.pageLayout === 'continuous')
  const viewerRef = useRef<HTMLDivElement>(null)
  // Continuous layout: pages in or near the viewport, the only ones that load and render.
  const [nearPages, setNearPages] = useState<ReadonlySet<number>>(new Set())
  // Continuous layout: where the viewport top sits, as a fraction of a page's height, to survive zoom.
  const anchorRef = useRef({ page: 1, fraction: 0 })
  // The scroll offset navigation last set, whose scroll event must not move currentPage.
  const jumpTopRef = useRef(-1)

  useLayoutEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const style = window.getComputedStyle(viewer)
    const horizontalPadding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
    setZoom(openingZoomForWidth(viewer.clientWidth - horizontalPadding))
  }, [documentId, setZoom])

  // Zoom resizes every page; keep the same spot of the same page at the top.
  useLayoutEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !continuous) return
    const { page, fraction } = anchorRef.current
    const element = pageElement(viewer, page)
    if (!element) return
    viewer.scrollTop = element.offsetTop + fraction * element.offsetHeight
    jumpTopRef.current = viewer.scrollTop
  }, [zoom, continuous])

  // Navigation (page buttons, shortcuts, outline, opening a paper, switching layout) shows the page from its top.
  useLayoutEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const page = useReaderStore.getState().currentPage
    const element = continuous ? pageElement(viewer, page) : null
    viewer.scrollTop = element ? element.offsetTop - JUMP_GAP : 0
    jumpTopRef.current = viewer.scrollTop
    if (element) anchorRef.current = { page, fraction: (viewer.scrollTop - element.offsetTop) / element.offsetHeight }
  }, [pageJump, continuous, documentId])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !continuous) return
    const observer = new IntersectionObserver(
      (entries) => {
        setNearPages((previous) => {
          const next = new Set(previous)
          for (const entry of entries) {
            const number = Number((entry.target as HTMLElement).dataset.page)
            if (entry.isIntersecting) next.add(number)
            else next.delete(number)
          }
          return next
        })
      },
      { root: viewer, rootMargin: '100% 0px' },
    )
    viewer.querySelectorAll('.reader-pdf-page').forEach((page) => observer.observe(page))
    return () => {
      observer.disconnect()
      setNearPages(new Set())
    }
  }, [continuous, documentId, pageCount])

  // Scrolling moves currentPage to the page under the middle of the viewport.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !continuous) return
    let frame = 0
    const update = () => {
      frame = 0
      const top = viewer.scrollTop
      const middle = top + viewer.clientHeight / 2
      const pages = viewer.querySelectorAll<HTMLElement>('.reader-pdf-page')
      let atTop: HTMLElement | null = null
      let atMiddle: HTMLElement | null = null
      for (const page of pages) {
        const bottom = page.offsetTop + page.offsetHeight
        if (!atTop && bottom > top) atTop = page
        if (bottom >= middle) {
          atMiddle = page
          break
        }
      }
      if (atTop) {
        anchorRef.current = { page: Number(atTop.dataset.page), fraction: (top - atTop.offsetTop) / atTop.offsetHeight }
      }
      if (top === jumpTopRef.current) return
      jumpTopRef.current = -1
      const visible = atMiddle ?? pages[pages.length - 1]
      if (visible) useReaderStore.getState().setVisiblePage(Number(visible.dataset.page))
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    viewer.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      viewer.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [continuous])

  const width = Math.floor((BASE_PAGE_WIDTH * zoom) / 100)

  return (
    <div ref={viewerRef} className={`reader-viewer ${continuous ? 'continuous' : ''}`}>
      {continuous ? (
        Array.from({ length: pageCount }, (_, index) => index + 1).map((number) => (
          <PdfPage key={number} number={number} width={width} active={number === currentPage || nearPages.has(number)} />
        ))
      ) : (
        <PdfPage key={currentPage} number={currentPage} width={width} active />
      )}
    </div>
  )
}
