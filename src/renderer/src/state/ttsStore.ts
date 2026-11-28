import { create } from 'zustand'
import type { TtsChunk, TtsSettings, TtsStatus } from '@shared/ipc'
import { TtsPlayer } from '../lib/ttsPlayer'
import { locateSentence, type SpeechRange } from '../lib/speechMap'
import { cleanIpcError } from './libraryStore'

// What is being read: the reader selection, the Settings preview, or one chat answer.
export type TtsSource = 'selection' | 'preview' | `message:${number}`

interface TtsState {
  status: TtsStatus | null
  activeSource: TtsSource | null
  // loading = waiting for the first sentence (includes model load on first use)
  phase: 'idle' | 'loading' | 'playing'
  // the sentence being heard right now, as offsets into the text given to speak()
  sentence: SpeechRange | null
  error: string
  load(): Promise<void>
  setStatus(status: TtsStatus): void
  saveSettings(settings: TtsSettings): Promise<void>
  speak(source: TtsSource, text: string): Promise<void>
  stop(): void
  toggle(source: TtsSource, text: string): void
}

const player = new TtsPlayer()
let activeRequestId: string | null = null

export function ttsAvailable(status: TtsStatus | null): boolean {
  return Boolean(status?.installed && status.settings.enabled)
}

export const useTtsStore = create<TtsState>((set, get) => ({
  status: null,
  activeSource: null,
  phase: 'idle',
  sentence: null,
  error: '',

  async load() {
    set({ status: await window.margin.invoke('tts:getStatus') })
  },

  setStatus(status) {
    if (!ttsAvailable(status)) get().stop()
    set({ status })
  },

  async saveSettings(settings) {
    get().stop() // voice and speed apply to the next request
    get().setStatus(await window.margin.invoke('tts:setSettings', settings))
  },

  async speak(source, text) {
    get().stop()
    const requestId = crypto.randomUUID()
    activeRequestId = requestId
    set({ activeSource: source, phase: 'loading', sentence: null, error: '' })
    let cursor = 0
    const onChunk = (chunk: TtsChunk) => {
      if (chunk.requestId !== requestId || activeRequestId !== requestId) return
      const sentence = locateSentence(text, chunk.text, cursor)
      if (sentence) cursor = sentence.end
      player.enqueue(chunk.pcm, chunk.sampleRate, sentence ? () => {
        if (activeRequestId === requestId) set({ sentence })
      } : undefined)
      set({ phase: 'playing' })
    }
    const unsubscribe = window.margin.onTtsChunk(onChunk)
    try {
      const result = await window.margin.invoke('tts:speak', { requestId, text })
      if (activeRequestId !== requestId || result.status !== 'completed') return
      // Generation runs ahead of playback; stay active until the audio has drained.
      player.finish(() => {
        if (activeRequestId !== requestId) return
        activeRequestId = null
        set({ activeSource: null, phase: 'idle', sentence: null })
      })
    } catch (err) {
      if (activeRequestId !== requestId) return
      activeRequestId = null
      player.stop()
      set({ activeSource: null, phase: 'idle', sentence: null, error: cleanIpcError(err) })
    } finally {
      unsubscribe()
    }
  },

  stop() {
    const requestId = activeRequestId
    if (!requestId) return
    activeRequestId = null
    player.stop()
    set({ activeSource: null, phase: 'idle', sentence: null })
    void window.margin.invoke('tts:stop', requestId).catch(() => undefined)
  },

  toggle(source, text) {
    if (get().activeSource === source) get().stop()
    else void get().speak(source, text)
  },
}))
