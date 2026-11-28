// Voice-model files on disk: pinned manifest, verified download, removal.
// Electron-free so it can be tested against a temp dir and a fake fetch.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface ModelFile {
  path: string
  bytes: number
  sha256: string
}

export interface ModelManifest {
  id: string
  repo: string // Hugging Face repo; also the directory layout transformers.js expects under the models root
  revision: string
  dtype: 'q8'
  files: ModelFile[]
}

// Kokoro-82M, 8-bit quantized. Pinned to a commit so the hashes below stay valid.
export const KOKORO_MODEL: ModelManifest = {
  id: 'kokoro-82m-v1.0-q8',
  repo: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
  dtype: 'q8',
  files: [
    { path: 'config.json', bytes: 44, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f' },
    { path: 'tokenizer.json', bytes: 3497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' },
    {
      path: 'tokenizer_config.json',
      bytes: 113,
      sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
    },
    {
      path: 'onnx/model_quantized.onnx',
      bytes: 92361116,
      sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
    },
  ],
}

const MARKER = 'installed.json'

export function modelBytes(manifest: ModelManifest): number {
  return manifest.files.reduce((total, file) => total + file.bytes, 0)
}

export function modelDir(root: string, manifest: ModelManifest): string {
  return join(root, ...manifest.repo.split('/'))
}

/** True only after a complete, verified download: the marker is written last. */
export function isInstalled(root: string, manifest: ModelManifest): boolean {
  const dir = modelDir(root, manifest)
  try {
    const marker = JSON.parse(readFileSync(join(dir, MARKER), 'utf8')) as { id?: unknown; revision?: unknown }
    if (marker.id !== manifest.id || marker.revision !== manifest.revision) return false
    return manifest.files.every((file) => statSync(join(dir, file.path)).size === file.bytes)
  } catch {
    return false
  }
}

export interface DownloadOptions {
  fetch: (url: string, init: { signal: AbortSignal }) => Promise<Response>
  signal: AbortSignal
  onProgress?: (receivedBytes: number, totalBytes: number) => void
}

function fileUrl(manifest: ModelManifest, file: ModelFile): string {
  return `https://huggingface.co/${manifest.repo}/resolve/${manifest.revision}/${file.path}`
}

/** Download and verify every file. Throws on network, size, or hash failure, leaving nothing installed. */
export async function downloadModel(root: string, manifest: ModelManifest, opts: DownloadOptions): Promise<void> {
  const dir = modelDir(root, manifest)
  const total = modelBytes(manifest)
  // A stale marker must not vouch for files that are about to be replaced.
  rmSync(join(dir, MARKER), { force: true })
  let received = 0
  let reported = 0
  const report = (force = false) => {
    // Throttle to about one event per percent; the renderer only draws a bar.
    if (!force && received - reported < total / 100) return
    reported = received
    opts.onProgress?.(received, total)
  }

  for (const file of manifest.files) {
    const target = join(dir, file.path)
    const partial = `${target}.part`
    mkdirSync(dirname(target), { recursive: true })
    try {
      const response = await opts.fetch(fileUrl(manifest, file), { signal: opts.signal })
      if (!response.ok || !response.body) throw new Error(`Download failed (HTTP ${response.status}).`)
      const hash = createHash('sha256')
      let size = 0
      const handle = await open(partial, 'w')
      try {
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > file.bytes) throw new Error(`Downloaded file is larger than expected: ${file.path}`)
          hash.update(value)
          await handle.write(value)
          received += value.byteLength
          report()
        }
      } finally {
        await handle.close()
      }
      opts.signal.throwIfAborted()
      if (size !== file.bytes || hash.digest('hex') !== file.sha256) {
        throw new Error(`Downloaded file failed verification: ${file.path}`)
      }
      renameSync(partial, target)
      report(true)
    } catch (error) {
      rmSync(partial, { force: true })
      throw error
    }
  }
  writeFileSync(join(dir, MARKER), JSON.stringify({ id: manifest.id, revision: manifest.revision }) + '\n')
}

export function removeModel(root: string, manifest: ModelManifest): void {
  const dir = modelDir(root, manifest)
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
}
