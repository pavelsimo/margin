import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'

const stubs = vi.hoisted(() => ({
  port: undefined as unknown as import('node:events').EventEmitter & { postMessage: ReturnType<typeof vi.fn> },
  env: {} as Record<string, unknown>,
  load: vi.fn(),
  sentences: [] as string[],
  gate: undefined as Promise<void> | undefined,
}))
// Stand in for the Electron utility-process environment: a parent port and a JSON config argument.
stubs.port = Object.assign(new EventEmitter(), { postMessage: vi.fn() })
Object.assign(process, { parentPort: stubs.port })
process.argv[2] = JSON.stringify({ modelsRoot: '/models', repo: 'org/model', dtype: 'q8' })
vi.mock('@huggingface/transformers', () => ({ env: stubs.env }))
vi.mock('kokoro-js', () => ({
  TextSplitterStream: class { push() {} close() {} },
  KokoroTTS: {
    from_pretrained: (...args: unknown[]) => stubs.load(...args),
  },
}))

const tts = {
  async *stream(_splitter: unknown, options: { voice: string; speed: number }) {
    for (const sentence of stubs.sentences) {
      await stubs.gate
      yield { text: `${sentence}|${options.voice}|${options.speed}`, audio: { audio: new Float32Array(2), sampling_rate: 24000 } }
    }
  },
}

await import('./tts-worker')
const posted = () => stubs.port.postMessage.mock.calls.map(([message]) => message as { kind: string; requestId: string; index?: number; message?: string })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const speak = (requestId: string) => stubs.port.emit('message', { data: { kind: 'speak', requestId, text: 'text', voice: 'bm_george', speed: 1.25 } })

beforeEach(() => {
  stubs.port.postMessage.mockClear()
  stubs.load.mockReset().mockResolvedValue(tts)
  stubs.sentences = ['One.', 'Two.']
  stubs.gate = undefined
})

// Runs first: the worker caches the loaded model for the tests that follow.
it('loads only the downloaded model from disk, reports a failed load, and retries it', async () => {
  stubs.load.mockRejectedValueOnce(new Error('model files missing'))
  speak('one')
  await settle()
  expect(stubs.env).toMatchObject({ allowRemoteModels: false, localModelPath: '/models' })
  expect(stubs.load).toHaveBeenCalledWith('org/model', { dtype: 'q8', device: 'cpu' })
  expect(posted()).toEqual([{ kind: 'error', requestId: 'one', message: 'model files missing' }])

  speak('two')
  await settle()
  expect(stubs.load).toHaveBeenCalledTimes(2)
  expect(posted().at(-1)).toEqual({ kind: 'done', requestId: 'two' })
})

it('posts one chunk per sentence and then done', async () => {
  speak('one')
  await settle()
  expect(posted().map((message) => [message.kind, message.index])).toEqual([['chunk', 0], ['chunk', 1], ['done', undefined]])
  const [chunk] = stubs.port.postMessage.mock.calls[0]
  expect(chunk).toMatchObject({ requestId: 'one', text: 'One.|bm_george|1.25', sampleRate: 24000 })
  expect(chunk.pcm).toBeInstanceOf(Float32Array)
})

it('stops between sentences when cancelled', async () => {
  let release!: () => void
  stubs.gate = new Promise((resolve) => { release = resolve })
  speak('one')
  await settle()
  stubs.port.emit('message', { data: { kind: 'cancel', requestId: 'one' } })
  release()
  await settle()
  expect(posted()).toEqual([])
})

it('abandons a request that is replaced and serves the new one', async () => {
  let release!: () => void
  stubs.gate = new Promise((resolve) => { release = resolve })
  speak('one')
  await settle()
  speak('two')
  release()
  await settle()
  expect(new Set(posted().map((message) => message.requestId))).toEqual(new Set(['two']))
  expect(posted().at(-1)).toMatchObject({ kind: 'done', requestId: 'two' })
})
