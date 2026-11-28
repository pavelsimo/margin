// Utility-process entry for read-aloud synthesis. Kokoro inference is CPU-heavy;
// running it here keeps the main process (and every IPC handler) responsive.
// It is a process rather than a worker thread because onnxruntime's native
// binding cannot be loaded twice in one process, so a restarted worker thread
// would fail with "Module did not self-register".
// Long-lived: loads the model once, then serves { kind: 'speak' } requests,
// posting one { kind: 'chunk' } per sentence, then { kind: 'done' }, or
// { kind: 'error' } on any failure. { kind: 'cancel' } stops between sentences.

import { env } from '@huggingface/transformers'
import { KokoroTTS, TextSplitterStream } from 'kokoro-js'
import type { TtsWorkerMessage, TtsWorkerRequest } from './services/ttsCore'

const port = process.parentPort
// The parent passes its configuration as a single JSON argument.
const { modelsRoot, repo, dtype } = JSON.parse(process.argv[2]) as { modelsRoot: string; repo: string; dtype: 'q8' }

// Only ever read the files the user downloaded from Settings; never fetch at speak time.
env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = modelsRoot

let model: Promise<KokoroTTS> | undefined
function loadModel(): Promise<KokoroTTS> {
  model ??= KokoroTTS.from_pretrained(repo, { dtype, device: 'cpu' })
  return model
}

const post = (message: TtsWorkerMessage) => port.postMessage(message)

let currentId: string | undefined
let queue: Promise<void> = Promise.resolve()

async function speak(request: Extract<TtsWorkerRequest, { kind: 'speak' }>): Promise<void> {
  const { requestId } = request
  if (currentId !== requestId) return // replaced or cancelled while queued
  try {
    const tts = await loadModel()
    const splitter = new TextSplitterStream()
    splitter.push(request.text)
    splitter.close()
    let index = 0
    const voice = request.voice as NonNullable<Parameters<KokoroTTS['generate']>[1]>['voice']
    for await (const { text, audio } of tts.stream(splitter, { voice, speed: request.speed })) {
      if (currentId !== requestId) return
      const pcm = audio.audio as Float32Array
      post({ kind: 'chunk', requestId, index: index++, text, sampleRate: audio.sampling_rate, pcm })
    }
    if (currentId === requestId) post({ kind: 'done', requestId })
  } catch (exc) {
    model = undefined // let the next request retry a failed load
    post({ kind: 'error', requestId, message: exc instanceof Error ? exc.message : String(exc) || 'TtsError' })
  }
}

port.on('message', ({ data }) => {
  const request = data as TtsWorkerRequest
  if (request.kind === 'cancel') {
    if (currentId === request.requestId) currentId = undefined
    return
  }
  // Marking the new request current makes the running one stop after its sentence.
  currentId = request.requestId
  queue = queue.then(() => speak(request))
})
