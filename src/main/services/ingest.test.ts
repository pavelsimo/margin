import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const workers = vi.hoisted(() => ({ instances: [] as EventEmitter[] }))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Worker: class extends EventEmitter {
      constructor() {
        super()
        workers.instances.push(this)
      }
      terminate() {
        // Explicit termination can report code 1 even after a successful import.
        queueMicrotask(() => this.emit('exit', 1))
        return Promise.resolve(1)
      }
    },
  }
})
vi.mock('../db', async () => {
  const { sqliteTestDatabase } = await import('./sqliteTestDatabase')
  const { database } = sqliteTestDatabase()
  database.exec(`
    CREATE TABLE document (id INTEGER PRIMARY KEY, page_count INTEGER);
    CREATE TABLE page (document_id INTEGER);
    CREATE TABLE ingestionerror (document_id INTEGER, message TEXT, created_at TEXT);
    INSERT INTO document VALUES (1, 0);
    INSERT INTO page VALUES (1);
  `)
  return { db: database, USER_ID: 1, utcnowSql: () => '2026-01-01 00:00:00.000000' }
})
vi.mock('../paths', () => ({ documentDir: () => '/unused-fixture-path' }))

import { db } from '../db'
import { ingestDocument } from './ingest'

beforeEach(() => {
  workers.instances.length = 0
  db.exec('DELETE FROM ingestionerror; UPDATE document SET page_count = 0;')
})

describe('ingestion worker completion', () => {
  it('does not mark a successful import as failed when terminating the worker', async () => {
    const result = ingestDocument(1, '/worker.js', '/paper.pdf')
    workers.instances[0].emit('message', { kind: 'done' })
    expect(await result).toBe(true)
    expect(db.prepare('SELECT page_count FROM document').get()).toEqual({ page_count: 1 })
    expect(db.prepare('SELECT * FROM ingestionerror').all()).toEqual([])
  })

  it.each([0, 1])('records an unexpected exit with code %i', async (code) => {
    const result = ingestDocument(1, '/worker.js', '/paper.pdf')
    workers.instances[0].emit('exit', code)
    expect(await result).toBe(false)
    expect(db.prepare('SELECT message FROM ingestionerror').all()).toEqual([
      { message: `ingest worker exited before completing (code ${code})` },
    ])
  })

  it('records a worker failure once and ignores late completion messages', async () => {
    const result = ingestDocument(1, '/worker.js', '/paper.pdf')
    workers.instances[0].emit('message', { kind: 'error', message: 'bad PDF' })
    workers.instances[0].emit('message', { kind: 'done' })
    expect(await result).toBe(false)
    expect(db.prepare('SELECT message FROM ingestionerror').all()).toEqual([{ message: 'bad PDF' }])
    expect(db.prepare('SELECT page_count FROM document').get()).toEqual({ page_count: 0 })
  })
})
