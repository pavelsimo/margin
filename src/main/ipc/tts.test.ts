import { EventEmitter } from 'node:events'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { TtsSettings } from '@shared/ipc'
import type { SpeakOptions } from '../services/ttsCore'

const stubs = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  windows: [] as { webContents: { send: (...args: unknown[]) => void } }[],
  settings: { enabled: true, voice: 'bf_emma', speed: 1.25 } as TtsSettings,
  installed: true,
  engine: {
    activeRequestId: undefined as string | undefined,
    speak: vi.fn(),
    stop: vi.fn(() => true),
    shutdown: vi.fn(async () => {}),
  },
  startDownload: vi.fn(),
  cancelDownload: vi.fn(),
  removeModel: vi.fn(async () => {}),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, callback: (...args: any[]) => any) => stubs.handlers.set(name, callback) },
  BrowserWindow: { getAllWindows: () => stubs.windows },
}))
vi.mock('../services/executableSettings', () => ({
  ttsSettings: () => ({ ...stubs.settings }),
  setTtsSettings: (settings: TtsSettings) => { stubs.settings = { ...settings } },
}))
vi.mock('../services/ttsRuntime', () => ({
  ttsEngine: stubs.engine,
  ttsModelBytes: 92,
  ttsModelInstalled: () => stubs.installed,
  ttsDownloading: () => false,
  startTtsDownload: stubs.startDownload,
  cancelTtsDownload: stubs.cancelDownload,
  removeTtsModel: stubs.removeModel,
}))
import { registerTtsIpc } from './tts'

beforeAll(registerTtsIpc)
beforeEach(() => {
  stubs.settings = { enabled: true, voice: 'bf_emma', speed: 1.25 }
  stubs.installed = true
  stubs.engine.activeRequestId = undefined
  stubs.engine.speak.mockReset().mockResolvedValue('completed')
  stubs.engine.stop.mockClear()
  stubs.engine.shutdown.mockClear()
  stubs.startDownload.mockClear()
})
function sender(id = 1) {
  return Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: vi.fn() })
}
const call = (channel: string, window = sender(), ...args: unknown[]) => stubs.handlers.get(channel)!({ sender: window }, ...args)

it('speaks with the saved voice and speed and routes audio to the requesting window', async () => {
  const window = sender()
  const pcm = new Float32Array([0.5])
  stubs.engine.speak.mockImplementation(async (_id: string, _text: string, opts: SpeakOptions) => {
    opts.onChunk({ index: 0, text: 'Hello there.', sampleRate: 24000, pcm })
    return 'completed'
  })
  await expect(call('tts:speak', window, { requestId: 'one', text: '  Hello there.  ' })).resolves.toEqual({ status: 'completed' })
  expect(stubs.engine.speak).toHaveBeenCalledWith('one', 'Hello there.', expect.objectContaining({ voice: 'bf_emma', speed: 1.25 }))
  expect(window.send).toHaveBeenCalledWith('tts:chunk', { requestId: 'one', index: 0, text: 'Hello there.', sampleRate: 24000, pcm })
})

it.each([
  ['a missing request id', { text: 'Hello' }, 'Invalid'],
  ['non-string text', { requestId: 'one', text: 42 }, 'Invalid'],
  ['blank text', { requestId: 'one', text: '   ' }, 'no text'],
  ['oversized text', { requestId: 'one', text: 'a'.repeat(50_001) }, 'too long'],
])('rejects %s before reaching the engine', async (_label, request, message) => {
  await expect(call('tts:speak', sender(), request)).rejects.toThrow(message)
  expect(stubs.engine.speak).not.toHaveBeenCalled()
})

it('refuses to speak while disabled or without the model', async () => {
  stubs.settings.enabled = false
  await expect(call('tts:speak', sender(), { requestId: 'one', text: 'Hello' })).rejects.toThrow('not enabled')
  stubs.settings.enabled = true
  stubs.installed = false
  await expect(call('tts:speak', sender(), { requestId: 'one', text: 'Hello' })).rejects.toThrow('not enabled')
  expect(stubs.engine.speak).not.toHaveBeenCalled()
})

it('only lets the owning window stop a request, and stops it when that window goes away', async () => {
  const owner = sender(1)
  let finish!: (outcome: 'stopped') => void
  stubs.engine.speak.mockReturnValue(new Promise((resolve) => { finish = resolve }))
  const speaking = call('tts:speak', owner, { requestId: 'one', text: 'Hello' })
  stubs.engine.activeRequestId = 'one'

  expect(await call('tts:stop', sender(2), 'one')).toBe(false)
  expect(stubs.engine.stop).not.toHaveBeenCalled()
  expect(await call('tts:stop', owner, 'one')).toBe(true)
  expect(stubs.engine.stop).toHaveBeenLastCalledWith('one')

  stubs.engine.stop.mockClear()
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true }) // hash-route change
  expect(stubs.engine.stop).not.toHaveBeenCalled()
  owner.emit('render-process-gone')
  expect(stubs.engine.stop).toHaveBeenCalledWith('one')

  finish('stopped')
  await expect(speaking).resolves.toEqual({ status: 'stopped' })
})

it('cannot be enabled before the model is downloaded', async () => {
  stubs.installed = false
  stubs.settings.enabled = false
  await expect(call('tts:setSettings', sender(), { enabled: true, voice: 'af_heart', speed: 1 })).rejects.toThrow('Download')
  expect(stubs.settings.enabled).toBe(false)
})

it('normalizes saved settings and releases the worker when disabled', async () => {
  const status = await call('tts:setSettings', sender(), { enabled: false, voice: 'nope', speed: 99 })
  expect(status.settings).toEqual({ enabled: false, voice: 'af_heart', speed: 2 })
  expect(stubs.engine.shutdown).toHaveBeenCalled()
})

it('starts a download only when the model is missing and broadcasts progress', async () => {
  await call('tts:downloadModel')
  expect(stubs.startDownload).not.toHaveBeenCalled()

  stubs.installed = false
  const window = { webContents: { send: vi.fn() } }
  stubs.windows.push(window)
  await call('tts:downloadModel')
  const emit = stubs.startDownload.mock.calls[0][0]
  emit({ phase: 'downloading', receivedBytes: 1, totalBytes: 92 })
  expect(window.webContents.send).toHaveBeenCalledWith('tts:download-progress', { phase: 'downloading', receivedBytes: 1, totalBytes: 92 })
})

it('turns the feature off when the model is removed', async () => {
  const status = await call('tts:removeModel')
  expect(stubs.removeModel).toHaveBeenCalled()
  expect(status.settings.enabled).toBe(false)
})
