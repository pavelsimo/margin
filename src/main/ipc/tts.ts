import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import type { TtsChunk, TtsDownloadProgress, TtsSettings, TtsSpeakRequest, TtsSpeakResult, TtsStatus } from '@shared/ipc'
import { TTS_MAX_TEXT_LENGTH, TTS_VOICES, normalizeTtsSettings } from '@shared/tts'
import { setTtsSettings, ttsSettings } from '../services/executableSettings'
import {
  cancelTtsDownload,
  removeTtsModel,
  startTtsDownload,
  ttsDownloading,
  ttsEngine,
  ttsModelBytes,
  ttsModelInstalled,
} from '../services/ttsRuntime'

function status(): TtsStatus {
  return {
    installed: ttsModelInstalled(),
    downloading: ttsDownloading(),
    modelBytes: ttsModelBytes,
    settings: ttsSettings(),
    voices: TTS_VOICES,
  }
}

function emitProgress(progress: TtsDownloadProgress): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('tts:download-progress', progress)
  }
}

// Speech belongs to the window that asked for it: stop when that window goes away.
const owners = new Map<string, number>()
const observedSenders = new WeakSet<WebContents>()
function stopOwner(ownerId: number): void {
  const requestId = ttsEngine.activeRequestId
  if (requestId !== undefined && owners.get(requestId) === ownerId) ttsEngine.stop(requestId)
}
function observeSender(sender: WebContents): void {
  if (observedSenders.has(sender)) return
  observedSenders.add(sender)
  const ownerId = sender.id
  sender.once('destroyed', () => stopOwner(ownerId))
  sender.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) stopOwner(ownerId)
  })
  sender.on('render-process-gone', () => stopOwner(ownerId))
}

export function shutdownTts(): Promise<void> {
  cancelTtsDownload()
  return ttsEngine.shutdown()
}

export function registerTtsIpc(): void {
  ipcMain.handle('tts:getStatus', () => status())
  ipcMain.handle('tts:setSettings', async (_e, settings: TtsSettings) => {
    const next = normalizeTtsSettings(settings)
    if (next.enabled && !ttsModelInstalled()) throw new Error('Download the voice model before enabling read aloud.')
    setTtsSettings(next)
    if (!next.enabled) await ttsEngine.shutdown()
    return status()
  })
  ipcMain.handle('tts:downloadModel', () => {
    if (!ttsModelInstalled()) startTtsDownload(emitProgress)
    return status()
  })
  ipcMain.handle('tts:cancelDownload', () => cancelTtsDownload())
  ipcMain.handle('tts:removeModel', async () => {
    await removeTtsModel()
    setTtsSettings({ ...ttsSettings(), enabled: false })
    return status()
  })
  ipcMain.handle('tts:speak', async (event, req: TtsSpeakRequest): Promise<TtsSpeakResult> => {
    if (!req || typeof req.requestId !== 'string' || !req.requestId || typeof req.text !== 'string') {
      throw new Error('Invalid read aloud request.')
    }
    const text = req.text.trim()
    if (!text) throw new Error('There is no text to read aloud.')
    if (text.length > TTS_MAX_TEXT_LENGTH) throw new Error('That selection is too long to read aloud.')
    const settings = ttsSettings()
    if (!settings.enabled || !ttsModelInstalled()) throw new Error('Read aloud is not enabled.')
    const sender = event.sender
    observeSender(sender)
    owners.set(req.requestId, sender.id)
    try {
      const outcome = await ttsEngine.speak(req.requestId, text, {
        voice: settings.voice,
        speed: settings.speed,
        onChunk: ({ index, text: sentence, sampleRate, pcm }) => {
          if (sender.isDestroyed()) return
          const chunk: TtsChunk = { requestId: req.requestId, index, text: sentence, sampleRate, pcm }
          sender.send('tts:chunk', chunk)
        },
      })
      return { status: outcome }
    } finally {
      owners.delete(req.requestId)
    }
  })
  ipcMain.handle('tts:stop', (event, requestId: string) => {
    if (typeof requestId !== 'string') throw new Error('Invalid request ID.')
    if (owners.get(requestId) !== event.sender.id) return false
    return ttsEngine.stop(requestId)
  })
}
