import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TtsEngine, type TtsWorkerLike, type TtsWorkerRequest } from './ttsCore'

class FakeWorker extends EventEmitter {
  posted: TtsWorkerRequest[] = []
  terminated = false
  postMessage(message: TtsWorkerRequest) { this.posted.push(message) }
  terminate() {
    this.terminated = true
    queueMicrotask(() => this.emit('exit', 1))
    return Promise.resolve(1)
  }
}

const pcm = new Float32Array([0.1, 0.2])
let workers: FakeWorker[]
let engine: TtsEngine
const opts = (onChunk = vi.fn()) => ({ voice: 'af_heart', speed: 1, onChunk })

beforeEach(() => {
  vi.useFakeTimers()
  workers = []
  engine = new TtsEngine(() => {
    const worker = new FakeWorker()
    workers.push(worker)
    return worker as unknown as TtsWorkerLike
  }, 1000)
})
afterEach(() => vi.useRealTimers())

describe('speech engine', () => {
  it('spawns the worker lazily, forwards chunks in order, and completes', async () => {
    expect(workers).toHaveLength(0)
    const onChunk = vi.fn()
    const result = engine.speak('one', 'Hello.', opts(onChunk))
    expect(workers[0].posted).toEqual([{ kind: 'speak', requestId: 'one', text: 'Hello.', voice: 'af_heart', speed: 1 }])

    workers[0].emit('message', { kind: 'chunk', requestId: 'one', index: 0, text: 'Hello.', sampleRate: 24000, pcm })
    workers[0].emit('message', { kind: 'done', requestId: 'one' })
    await expect(result).resolves.toBe('completed')
    expect(onChunk).toHaveBeenCalledWith({ index: 0, text: 'Hello.', sampleRate: 24000, pcm })
    expect(engine.activeRequestId).toBeUndefined()
  })

  it('reuses the worker and lets a new request replace the one in flight', async () => {
    const firstChunks = vi.fn()
    const first = engine.speak('one', 'First.', opts(firstChunks))
    const second = engine.speak('two', 'Second.', opts())
    await expect(first).resolves.toBe('stopped')
    expect(workers).toHaveLength(1)
    expect(workers[0].posted.map((message) => `${message.kind}:${message.requestId}`)).toEqual([
      'speak:one', 'cancel:one', 'speak:two',
    ])

    // A sentence the worker had already started for the old request is dropped.
    workers[0].emit('message', { kind: 'chunk', requestId: 'one', index: 0, text: 'Hello.', sampleRate: 24000, pcm })
    expect(firstChunks).not.toHaveBeenCalled()
    workers[0].emit('message', { kind: 'done', requestId: 'two' })
    await expect(second).resolves.toBe('completed')
  })

  it('stops only the named request', async () => {
    const result = engine.speak('one', 'Hello.', opts())
    expect(engine.stop('other')).toBe(false)
    expect(engine.stop('one')).toBe(true)
    await expect(result).resolves.toBe('stopped')
    expect(engine.stop()).toBe(false)
  })

  it('rejects with the worker error and stays usable', async () => {
    const failed = engine.speak('one', 'Hello.', opts())
    workers[0].emit('message', { kind: 'error', requestId: 'one', message: 'model missing' })
    await expect(failed).rejects.toThrow('model missing')

    const retry = engine.speak('two', 'Again.', opts())
    workers[0].emit('message', { kind: 'done', requestId: 'two' })
    await expect(retry).resolves.toBe('completed')
  })

  it('fails the active request when the worker dies and respawns for the next one', async () => {
    const result = engine.speak('one', 'Hello.', opts())
    workers[0].emit('exit', 134)
    await expect(result).rejects.toThrow('exited unexpectedly (code 134)')

    void engine.speak('two', 'Again.', opts())
    expect(workers).toHaveLength(2)
  })

  it('releases the worker after an idle period, but not while speaking', async () => {
    const first = engine.speak('one', 'Hello.', opts())
    await vi.advanceTimersByTimeAsync(5000)
    expect(workers[0].terminated).toBe(false)

    workers[0].emit('message', { kind: 'done', requestId: 'one' })
    await first
    await vi.advanceTimersByTimeAsync(999)
    expect(workers[0].terminated).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(workers[0].terminated).toBe(true)

    void engine.speak('two', 'Again.', opts())
    expect(workers).toHaveLength(2)
  })

  it('shuts down by stopping speech and terminating the worker without reporting a crash', async () => {
    const result = engine.speak('one', 'Hello.', opts())
    await engine.shutdown()
    await expect(result).resolves.toBe('stopped')
    expect(workers[0].terminated).toBe(true)
    await engine.shutdown() // idempotent
  })
})
