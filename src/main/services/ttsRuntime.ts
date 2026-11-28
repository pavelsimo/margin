// Electron composition for read aloud: where the model lives, the download in
// flight, and the engine backed by a utility process. Logic lives in ttsModelCore / ttsCore.

import { net, utilityProcess } from 'electron'
import { join } from 'node:path'
import type { TtsDownloadProgress } from '@shared/ipc'
import { DATA_ROOT } from '../paths'
import { TtsEngine, type TtsWorkerLike } from './ttsCore'
import { downloadModel, isInstalled, KOKORO_MODEL, modelBytes, removeModel } from './ttsModelCore'

const MODELS_ROOT = join(DATA_ROOT, 'models', 'tts')

// A fresh process per start: onnxruntime's native binding cannot be reloaded inside one process.
function spawnSpeechProcess(): TtsWorkerLike {
  const config = { modelsRoot: MODELS_ROOT, repo: KOKORO_MODEL.repo, dtype: KOKORO_MODEL.dtype }
  const child = utilityProcess.fork(process.env.MARGIN_TTS_WORKER_PATH!, [JSON.stringify(config)], {
    serviceName: 'Margin read aloud',
  })
  let exited = false
  const exitListeners: (() => void)[] = []
  child.once('exit', () => {
    exited = true
    for (const listener of exitListeners.splice(0)) listener()
  })
  return {
    postMessage: (message) => child.postMessage(message),
    terminate: () =>
      new Promise<void>((resolve) => {
        if (exited) return resolve()
        exitListeners.push(resolve)
        child.kill()
      }),
    on: (event: 'message' | 'error' | 'exit', listener: (value: never) => void) => {
      // A utility process reports failures through its exit code; it has no 'error' event to forward.
      if (event !== 'error') child.on(event as 'exit', listener as (code: number) => void)
    },
  }
}

export const ttsEngine = new TtsEngine(spawnSpeechProcess)

export const ttsModelBytes = modelBytes(KOKORO_MODEL)

export function ttsModelInstalled(): boolean {
  return isInstalled(MODELS_ROOT, KOKORO_MODEL)
}

let download: AbortController | undefined

export function ttsDownloading(): boolean {
  return download !== undefined
}

/** Start the model download in the background; progress and the outcome arrive through onProgress. */
export function startTtsDownload(onProgress: (progress: TtsDownloadProgress) => void): void {
  if (download) return
  const controller = new AbortController()
  download = controller
  const totalBytes = ttsModelBytes
  let receivedBytes = 0
  onProgress({ phase: 'downloading', receivedBytes, totalBytes })
  downloadModel(MODELS_ROOT, KOKORO_MODEL, {
    fetch: (url, init) => net.fetch(url, init),
    signal: controller.signal,
    onProgress: (received) => {
      receivedBytes = received
      onProgress({ phase: 'downloading', receivedBytes, totalBytes })
    },
  }).then(
    () => {
      download = undefined
      onProgress({ phase: 'done', receivedBytes: totalBytes, totalBytes })
    },
    (error: unknown) => {
      download = undefined
      if (controller.signal.aborted) onProgress({ phase: 'cancelled', receivedBytes, totalBytes })
      else {
        const message = error instanceof Error ? error.message : String(error)
        onProgress({ phase: 'failed', receivedBytes, totalBytes, error: message })
      }
    },
  )
}

export function cancelTtsDownload(): void {
  download?.abort()
}

export async function removeTtsModel(): Promise<void> {
  cancelTtsDownload()
  await ttsEngine.shutdown() // the speech process holds the model file open
  removeModel(MODELS_ROOT, KOKORO_MODEL)
}
