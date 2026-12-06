/** Checkpoint index persistence and retention tests. */
import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CheckpointStore } from './store.js'
import { workspaceKey } from './paths.js'
import { tempDir } from '../test/git-support.js'
import type { Checkpoint, UndoRecord } from './types.js'

const logger = { info: vi.fn(), warn: vi.fn() }

/** One undo record covering both halves. */
function undoRecord(): UndoRecord {
  return {
    turn: 2,
    at: 1_800_000_000_100,
    files: { repoRoot: '/work/demo', tree: 'tree-before', afterTree: 'tree-after' },
    conversation: { shadowed: [1, 2], head: 3, surfaceHash: 'hash' },
  }
}

/** One complete checkpoint for a session. */
function checkpoint(turn: number): Checkpoint {
  return {
    turn,
    at: 1_800_000_000_000 + turn,
    cwd: '/work/demo',
    repoRoot: '/work/demo',
    workspaceKey: 'workspace',
    beforeTree: 'abc'.padEnd(40, '0'),
    complete: true,
  }
}

describe('CheckpointStore', () => {
  it('saves, replaces, and loads per-turn checkpoints', async () => {
    const root = await tempDir('dsh-rewind-store-')
    const store = new CheckpointStore(root, 30, logger)
    expect(await store.load('session-a')).toEqual({ version: 1, sessionId: 'session-a', checkpoints: [] })

    await store.saveCheckpoint('session-a', checkpoint(1))
    await store.saveCheckpoint('session-a', checkpoint(2))
    await store.saveCheckpoint('session-a', { ...checkpoint(1), complete: false, reason: 'boom' })

    const record = await store.load('session-a')
    expect(record.checkpoints.map(entry => entry.turn)).toEqual([1, 2])
    expect(record.checkpoints[0]?.complete).toBe(false)
    expect((await store.checkpoint('session-a', 2))?.beforeTree).toBe(checkpoint(2).beforeTree)
    expect(await store.checkpoint('session-a', 9)).toBeUndefined()
  })

  it('drops malformed stored entries instead of failing', async () => {
    const root = await tempDir('dsh-rewind-store-')
    const store = new CheckpointStore(root, 30, logger)
    const sessions = join(root, 'sessions')
    await mkdir(sessions, { recursive: true })
    await writeFile(join(sessions, 'session-a.json'), JSON.stringify({
      version: 1,
      sessionId: 'session-a',
      checkpoints: [checkpoint(1), { turn: 'nope' }, null, { ...checkpoint(2), complete: 'yes' }],
    }))
    const record = await store.load('session-a')
    expect(record.checkpoints).toHaveLength(1)
    expect(record.checkpoints[0]?.turn).toBe(1)
  })

  it('prunes old session indexes and unreferenced object stores', async () => {
    const root = await tempDir('dsh-rewind-store-')
    const store = new CheckpointStore(root, 1, logger)
    await store.saveCheckpoint('session-old', { ...checkpoint(1), workspaceKey: 'old-store' })
    await store.saveCheckpoint('session-new', { ...checkpoint(1), workspaceKey: 'new-store' })
    const old = Date.now() / 1000 - 10 * 24 * 60 * 60
    await utimes(join(root, 'sessions', 'session-old.json'), old, old)
    await mkdir(join(root, 'workspaces', 'old-store'), { recursive: true })
    await mkdir(join(root, 'workspaces', 'new-store'), { recursive: true })
    await utimes(join(root, 'workspaces', 'old-store'), old, old)
    await utimes(join(root, 'workspaces', 'new-store'), old, old)

    await store.prune()

    expect(await readdir(join(root, 'sessions'))).toEqual(['session-new.json'])
    expect(await readdir(join(root, 'workspaces'))).toEqual(['new-store'])
  })

  it('saves, preserves, and clears the undo record', async () => {
    const root = await tempDir('dsh-rewind-store-')
    const store = new CheckpointStore(root, 30, logger)
    await store.saveUndo('session-a', undoRecord())
    expect(await store.loadUndo('session-a')).toEqual(undoRecord())

    await store.saveCheckpoint('session-a', checkpoint(3))
    expect(await store.loadUndo('session-a')).toEqual(undoRecord())

    await store.clearUndo('session-a')
    expect(await store.loadUndo('session-a')).toBeUndefined()
    expect((await store.load('session-a')).checkpoints).toHaveLength(1)
  })

  it('drops a malformed undo record but keeps the checkpoints', async () => {
    const root = await tempDir('dsh-rewind-store-')
    const store = new CheckpointStore(root, 30, logger)
    const sessions = join(root, 'sessions')
    await mkdir(sessions, { recursive: true })
    await writeFile(join(sessions, 'session-a.json'), JSON.stringify({
      version: 1,
      sessionId: 'session-a',
      checkpoints: [checkpoint(1)],
      undo: { turn: 1, at: 1, conversation: { head: 1, shadowed: ['x'], surfaceHash: 'h' } },
    }))
    const record = await store.load('session-a')
    expect(record.checkpoints).toHaveLength(1)
    expect(record.undo).toBeUndefined()
  })

  it('keeps an object store referenced only by the undo record', async () => {
    const root = await tempDir('dsh-rewind-store-')
    const store = new CheckpointStore(root, 1, logger)
    await store.saveUndo('session-undo', {
      turn: 1,
      at: 1_800_000_000_000,
      files: { repoRoot: '/work/undo-only', tree: 'a', afterTree: 'b' },
    })
    const referenced = workspaceKey('/work/undo-only')
    await mkdir(join(root, 'workspaces', referenced), { recursive: true })
    const old = Date.now() / 1000 - 10 * 24 * 60 * 60
    await utimes(join(root, 'workspaces', referenced), old, old)

    await store.prune()

    expect(await readdir(join(root, 'workspaces'))).toEqual([referenced])
  })
})
