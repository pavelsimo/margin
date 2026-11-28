// Read-aloud (local text-to-speech) constants shared by main and renderer.

import type { TtsSettings, TtsVoice } from './ipc'

// Kokoro voices bundled with kokoro-js. The id prefix encodes accent (a/b) and gender (f/m).
const VOICE_IDS = [
  'af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river',
  'af_sarah', 'af_sky', 'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx',
  'am_puck', 'am_santa', 'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_fable', 'bm_george',
  'bm_lewis',
] as const

export const TTS_VOICES: TtsVoice[] = VOICE_IDS.map((id) => {
  const name = id.slice(3)
  return {
    id,
    label: `${name[0].toUpperCase()}${name.slice(1)} (${id[1] === 'f' ? 'female' : 'male'})`,
    group: id[0] === 'a' ? 'American English' : 'British English',
  }
})

export const TTS_SPEEDS = [0.75, 1, 1.25, 1.5] as const
export const TTS_MIN_SPEED = 0.5
export const TTS_MAX_SPEED = 2
export const TTS_SAMPLE_RATE = 24000
export const TTS_MAX_TEXT_LENGTH = 50_000

export const DEFAULT_TTS_SETTINGS: TtsSettings = { enabled: false, voice: 'af_heart', speed: 1 }

export function isTtsVoice(value: unknown): value is string {
  return typeof value === 'string' && (VOICE_IDS as readonly string[]).includes(value)
}

/** Coerce untrusted input (settings file, IPC payload) to valid settings; bad fields fall back to defaults. */
export function normalizeTtsSettings(candidate: unknown): TtsSettings {
  const source = candidate && typeof candidate === 'object' && !Array.isArray(candidate)
    ? candidate as Record<string, unknown>
    : {}
  const speed = typeof source.speed === 'number' && Number.isFinite(source.speed)
    ? Math.min(TTS_MAX_SPEED, Math.max(TTS_MIN_SPEED, source.speed))
    : DEFAULT_TTS_SETTINGS.speed
  return {
    enabled: source.enabled === true,
    voice: isTtsVoice(source.voice) ? source.voice : DEFAULT_TTS_SETTINGS.voice,
    speed,
  }
}
