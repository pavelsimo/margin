import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadModel, isInstalled, modelBytes, modelDir, removeModel, type ModelManifest } from './ttsModelCore'

const contents: Record<string, string> = { 'config.json': '{"a":1}', 'onnx/model.onnx': 'weights-'.repeat(200) }
const manifest: ModelManifest = {
  id: 'test-model',
  repo: 'org/model',
  revision: 'abc123',
  dtype: 'q8',
  files: Object.entries(contents).map(([path, body]) => ({
    path,
    bytes: Buffer.byteLength(body),
    sha256: createHash('sha256').update(body).digest('hex'),
  })),
}

// Serves each file in small pieces so progress and mid-stream aborts are exercised.
function fakeFetch(overrides: Record<string, string> = {}) {
  return vi.fn(async (url: string, init: { signal: AbortSignal }) => {
    const path = url.split('/resolve/abc123/')[1]
    const body = Buffer.from(overrides[path] ?? contents[path])
    let offset = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (init.signal.aborted) return controller.error(init.signal.reason)
        if (offset >= body.length) return controller.close()
        controller.enqueue(body.subarray(offset, (offset += 64)))
      },
    })
    return new Response(stream)
  })
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return (readdirSync(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()
}

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'margin-tts-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('voice model download', () => {
  it('downloads pinned files, reports progress, and marks the model installed last', async () => {
    const fetch = fakeFetch()
    const progress: number[] = []
    expect(isInstalled(root, manifest)).toBe(false)

    await downloadModel(root, manifest, {
      fetch,
      signal: new AbortController().signal,
      onProgress: (received, total) => {
        expect(total).toBe(modelBytes(manifest))
        progress.push(received)
      },
    })

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://huggingface.co/org/model/resolve/abc123/config.json',
      'https://huggingface.co/org/model/resolve/abc123/onnx/model.onnx',
    ])
    expect(readFileSync(join(modelDir(root, manifest), 'onnx/model.onnx'), 'utf8')).toBe(contents['onnx/model.onnx'])
    expect(progress.at(-1)).toBe(modelBytes(manifest))
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(progress.length).toBeGreaterThan(2)
    expect(isInstalled(root, manifest)).toBe(true)
    expect(filesUnder(modelDir(root, manifest))).toEqual(['config.json', 'installed.json', 'model.onnx'])
  })

  it('rejects a file whose contents do not match the pinned hash', async () => {
    const tampered = contents['onnx/model.onnx'].replace('w', 'W')
    await expect(downloadModel(root, manifest, {
      fetch: fakeFetch({ 'onnx/model.onnx': tampered }),
      signal: new AbortController().signal,
    })).rejects.toThrow('failed verification')
    expect(isInstalled(root, manifest)).toBe(false)
    expect(filesUnder(modelDir(root, manifest))).toEqual(['config.json'])
  })

  it('rejects a file that is larger than expected without buffering it all', async () => {
    await expect(downloadModel(root, manifest, {
      fetch: fakeFetch({ 'config.json': 'x'.repeat(5000) }),
      signal: new AbortController().signal,
    })).rejects.toThrow('larger than expected')
    expect(filesUnder(modelDir(root, manifest))).toEqual([])
  })

  it('leaves no partial file and no install marker when cancelled mid-download', async () => {
    const controller = new AbortController()
    await expect(downloadModel(root, manifest, {
      fetch: fakeFetch(),
      signal: controller.signal,
      onProgress: (received) => { if (received > 200) controller.abort() },
    })).rejects.toThrow()
    expect(isInstalled(root, manifest)).toBe(false)
    expect(filesUnder(modelDir(root, manifest))).toEqual(['config.json'])
  })

  it('surfaces HTTP failures', async () => {
    await expect(downloadModel(root, manifest, {
      fetch: async () => new Response('nope', { status: 503 }),
      signal: new AbortController().signal,
    })).rejects.toThrow('HTTP 503')
  })

  it('does not treat a different revision or a truncated file as installed', async () => {
    await downloadModel(root, manifest, { fetch: fakeFetch(), signal: new AbortController().signal })
    expect(isInstalled(root, { ...manifest, revision: 'newer' })).toBe(false)
    rmSync(join(modelDir(root, manifest), 'onnx/model.onnx'))
    expect(isInstalled(root, manifest)).toBe(false)
  })

  it('removes the model directory', async () => {
    await downloadModel(root, manifest, { fetch: fakeFetch(), signal: new AbortController().signal })
    removeModel(root, manifest)
    expect(existsSync(modelDir(root, manifest))).toBe(false)
    expect(isInstalled(root, manifest)).toBe(false)
    removeModel(root, manifest) // removing twice is harmless
  })
})
