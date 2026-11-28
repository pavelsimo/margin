// Owns the long-lived speech worker (a utility process in the app) and the single
// active read-aloud request. The worker is injected so this stays testable
// without onnxruntime or Electron.

export type TtsWorkerRequest =
  | { kind: 'speak'; requestId: string; text: string; voice: string; speed: number }
  | { kind: 'cancel'; requestId: string }

export type TtsWorkerMessage =
  | { kind: 'chunk'; requestId: string; index: number; text: string; sampleRate: number; pcm: Float32Array }
  | { kind: 'done'; requestId: string }
  | { kind: 'error'; requestId: string; message: string }

export interface TtsWorkerLike {
  postMessage(message: TtsWorkerRequest): void
  terminate(): Promise<unknown>
  on(event: 'message', listener: (message: TtsWorkerMessage) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
}

export interface SpeakOptions {
  voice: string
  speed: number
  // text is the sentence this audio speaks, a verbatim substring of the request text
  onChunk: (chunk: { index: number; text: string; sampleRate: number; pcm: Float32Array }) => void
}

export type SpeakOutcome = 'completed' | 'stopped'

interface ActiveRequest {
  requestId: string
  onChunk: SpeakOptions['onChunk']
  resolve: (outcome: SpeakOutcome) => void
  reject: (error: Error) => void
}

const IDLE_MS = 5 * 60_000

export class TtsEngine {
  private worker: TtsWorkerLike | undefined
  private active: ActiveRequest | undefined
  private idleTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly spawn: () => TtsWorkerLike,
    private readonly idleMs = IDLE_MS,
  ) {}

  /** Synthesize text sentence by sentence. A new request replaces the one in flight. */
  speak(requestId: string, text: string, opts: SpeakOptions): Promise<SpeakOutcome> {
    this.stop()
    clearTimeout(this.idleTimer)
    const worker = this.ensureWorker()
    return new Promise<SpeakOutcome>((resolve, reject) => {
      this.active = { requestId, onChunk: opts.onChunk, resolve, reject }
      worker.postMessage({ kind: 'speak', requestId, text, voice: opts.voice, speed: opts.speed })
    })
  }

  /** Stop the active request, or only the named one. Returns whether anything was stopped. */
  stop(requestId?: string): boolean {
    const active = this.active
    if (!active || (requestId !== undefined && active.requestId !== requestId)) return false
    this.worker?.postMessage({ kind: 'cancel', requestId: active.requestId })
    this.settle('stopped')
    return true
  }

  get activeRequestId(): string | undefined {
    return this.active?.requestId
  }

  async shutdown(): Promise<void> {
    clearTimeout(this.idleTimer)
    this.stop()
    const worker = this.worker
    this.worker = undefined
    if (worker) await worker.terminate()
  }

  private ensureWorker(): TtsWorkerLike {
    if (this.worker) return this.worker
    const worker = this.spawn()
    this.worker = worker
    worker.on('message', (message) => {
      // Late messages from a replaced or stopped request are dropped here.
      if (worker !== this.worker || message.requestId !== this.active?.requestId) return
      if (message.kind === 'chunk') {
        this.active.onChunk({ index: message.index, text: message.text, sampleRate: message.sampleRate, pcm: message.pcm })
      } else if (message.kind === 'done') {
        this.settle('completed')
      } else {
        this.fail(new Error(message.message))
      }
    })
    worker.on('error', (error) => this.dropWorker(worker, error.message || 'speech worker error'))
    worker.on('exit', (code) => this.dropWorker(worker, `speech worker exited unexpectedly (code ${code})`))
    return worker
  }

  private dropWorker(worker: TtsWorkerLike, message: string): void {
    if (worker !== this.worker) return // already replaced or shut down on purpose
    this.worker = undefined
    clearTimeout(this.idleTimer)
    this.fail(new Error(message))
  }

  private settle(outcome: SpeakOutcome): void {
    const active = this.active
    if (!active) return
    this.active = undefined
    this.scheduleIdleShutdown()
    active.resolve(outcome)
  }

  private fail(error: Error): void {
    const active = this.active
    if (!active) return
    this.active = undefined
    this.scheduleIdleShutdown()
    active.reject(error)
  }

  // The loaded model holds a few hundred MB; release it when reading stops for a while.
  private scheduleIdleShutdown(): void {
    clearTimeout(this.idleTimer)
    if (!this.worker) return
    this.idleTimer = setTimeout(() => void this.shutdown(), this.idleMs)
    this.idleTimer.unref?.()
  }
}
