import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as mupdf from 'mupdf'
import { afterEach, expect, it, vi } from 'vitest'

const worker = vi.hoisted(() => ({
  workerData: { pdfPath: '' },
  messages: [] as any[],
}))

vi.mock('node:worker_threads', () => ({
  workerData: worker.workerData,
  parentPort: {
    postMessage(message: unknown, transfer: ArrayBuffer[] = []) {
      // Exercise the real transfer rules, including rejection of pooled Buffers.
      worker.messages.push(structuredClone(message, { transfer }))
    },
  },
}))

let directory: string
afterEach(() => rmSync(directory, { recursive: true, force: true }))

it('transfers small page PNGs and completes a multi-page PDF import', async () => {
  directory = mkdtempSync(join(tmpdir(), 'margin-ingest-worker-'))
  worker.workerData.pdfPath = join(directory, 'small-pages.pdf')
  const pdf = new mupdf.PDFDocument()
  for (let i = 0; i < 2; i++) {
    pdf.insertPage(-1, pdf.addPage([0, 0, 16, 16], 0, {}, ''))
  }
  const bytes = pdf.saveToBuffer()
  writeFileSync(worker.workerData.pdfPath, bytes.asUint8Array())
  bytes.destroy()
  pdf.destroy()

  await import('./ingest-worker')

  expect(worker.messages.map((message) => message.kind)).toEqual(['meta', 'page', 'page', 'done'])
  expect(worker.messages[0].pageCount).toBe(2)
  for (const [index, message] of worker.messages.slice(1, 3).entries()) {
    const png = Buffer.from(message.page.png)
    expect(message.page.number).toBe(index + 1)
    expect(png.length).toBeLessThan(Buffer.poolSize / 2)
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    const image = new mupdf.Image(png)
    expect([image.getWidth(), image.getHeight()]).toEqual([32, 32])
    image.destroy()
  }
})
