import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import type { DisplayMessage } from '../../state/readerStore'

const tts = vi.hoisted(() => ({
  state: { status: null as { installed: boolean; settings: { enabled: boolean } } | null, activeSource: null as string | null, toggle: () => {} },
}))
vi.mock('../../state/ttsStore', () => ({
  ttsAvailable: (status: typeof tts.state.status) => Boolean(status?.installed && status.settings.enabled),
  useTtsStore: (selector: (state: typeof tts.state) => unknown) => selector(tts.state),
}))
import { MessageRow } from './ChatSidebar'

const assistant: DisplayMessage = {
  key: 7,
  role: 'assistant',
  content: 'An answer',
  rawContent: 'An answer',
  ctx: '',
  isError: false,
  createdAt: '2026-07-19 15:22:00.000000',
}

beforeEach(() => { tts.state = { status: null, activeSource: null, toggle: () => {} } })

it.each([
  ['the status has not loaded', null],
  ['the model is not installed', { installed: false, settings: { enabled: true } }],
  ['the feature is disabled', { installed: true, settings: { enabled: false } }],
])('hides read aloud on answers when %s', (_label, status) => {
  tts.state.status = status
  expect(renderToStaticMarkup(<MessageRow m={assistant} />)).not.toContain('Read aloud')
})

it('offers read aloud on completed answers once enabled, and stop while that answer is playing', () => {
  tts.state.status = { installed: true, settings: { enabled: true } }
  expect(renderToStaticMarkup(<MessageRow m={assistant} />)).toContain('aria-label="Read aloud"')
  expect(renderToStaticMarkup(<MessageRow m={{ ...assistant, isError: true }} />)).not.toContain('Read aloud')

  tts.state.activeSource = 'message:7'
  expect(renderToStaticMarkup(<MessageRow m={assistant} />)).toContain('aria-label="Stop reading"')
  expect(renderToStaticMarkup(<MessageRow m={{ ...assistant, key: 8 }} />)).toContain('aria-label="Read aloud"')
})
