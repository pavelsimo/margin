// Gapless playback of synthesized speech. Each sentence arrives as raw PCM and
// is scheduled on the Web Audio clock right after the previous one. Synthesis
// runs ahead of playback, so a caller that needs to know when a sentence is
// actually heard passes onStart.

const LEAD_SECONDS = 0.05 // headroom so a chunk is never scheduled in the past

export class TtsPlayer {
  private context: AudioContext | undefined
  private nextTime = 0
  private readonly sources = new Set<AudioBufferSourceNode>()
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  private onDrained: (() => void) | undefined

  enqueue(pcm: Float32Array, sampleRate: number, onStart?: () => void): void {
    if (!pcm.length) return
    const context = (this.context ??= new AudioContext({ sampleRate }))
    if (context.state === 'suspended') void context.resume()
    const buffer = context.createBuffer(1, pcm.length, sampleRate)
    buffer.getChannelData(0).set(pcm)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.onended = () => {
      this.sources.delete(source)
      if (!this.sources.size) this.drained()
    }
    this.sources.add(source)
    const startAt = Math.max(this.nextTime, context.currentTime + LEAD_SECONDS)
    source.start(startAt)
    if (onStart) {
      const timer = setTimeout(() => {
        this.timers.delete(timer)
        onStart()
      }, Math.max(0, (startAt - context.currentTime) * 1000))
      this.timers.add(timer)
    }
    this.nextTime = startAt + buffer.duration
  }

  /** No more audio is coming: call back once everything queued has played. */
  finish(onDrained: () => void): void {
    this.onDrained = onDrained
    if (!this.sources.size) this.drained()
  }

  stop(): void {
    this.onDrained = undefined
    for (const source of this.sources) {
      source.onended = null
      try { source.stop() } catch { /* not started yet */ }
    }
    this.sources.clear()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    this.nextTime = 0
  }

  private drained(): void {
    const callback = this.onDrained
    this.onDrained = undefined
    this.nextTime = 0
    callback?.()
  }
}
