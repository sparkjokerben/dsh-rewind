/** Durable per-session checkpoint index under the plugin storage directory. */
import { readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { readJsonFile, removePath, sha256, workspaceKey, writeJsonAtomic } from './paths.js'
import type {
  Checkpoint, LoggerLike, SessionRecord, UndoConversation, UndoFiles, UndoRecord,
} from './types.js'

/** Milliseconds in one day. */
const DAY_MS = 24 * 60 * 60 * 1000

/** File-name-safe spelling of one session id. */
function sessionFileName(sessionId: string): string {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(sessionId) ? sessionId : sha256(sessionId).slice(0, 40)
}

/** Validate one stored checkpoint; unknown or malformed entries are dropped. */
function parseCheckpoint(value: unknown): Checkpoint | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const turn = record['turn']
  const at = record['at']
  const cwd = record['cwd']
  const repoRoot = record['repoRoot']
  const workspaceKey = record['workspaceKey']
  const beforeTree = record['beforeTree']
  const complete = record['complete']
  if (typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 0) return undefined
  if (typeof at !== 'number' || !Number.isFinite(at)) return undefined
  if (typeof cwd !== 'string' || cwd === '') return undefined
  if (typeof repoRoot !== 'string' || repoRoot === '') return undefined
  if (typeof workspaceKey !== 'string' || workspaceKey === '') return undefined
  if (typeof beforeTree !== 'string') return undefined
  if (typeof complete !== 'boolean') return undefined
  const reason = record['reason']
  return {
    turn,
    at,
    cwd,
    repoRoot,
    workspaceKey,
    beforeTree,
    complete,
    ...(typeof reason === 'string' && reason !== '' ? { reason } : {}),
  }
}

/** Whether a JSON value is a non-negative safe integer. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Validate one stored undo record; malformed records are dropped. */
function parseUndo(value: unknown): UndoRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const turn = record['turn']
  const at = record['at']
  if (!isCount(turn) || typeof at !== 'number' || !Number.isFinite(at)) return undefined
  let files: UndoFiles | undefined
  const rawFiles = record['files']
  if (rawFiles !== undefined) {
    if (typeof rawFiles !== 'object' || rawFiles === null) return undefined
    const entry = rawFiles as Record<string, unknown>
    const repoRoot = entry['repoRoot']
    const tree = entry['tree']
    const afterTree = entry['afterTree']
    if (typeof repoRoot !== 'string' || repoRoot === '') return undefined
    if (typeof tree !== 'string' || tree === '') return undefined
    if (typeof afterTree !== 'string' || afterTree === '') return undefined
    files = { repoRoot, tree, afterTree }
  }
  let conversation: UndoConversation | undefined
  const rawConversation = record['conversation']
  if (rawConversation !== undefined) {
    if (typeof rawConversation !== 'object' || rawConversation === null) return undefined
    const entry = rawConversation as Record<string, unknown>
    const head = entry['head']
    const surfaceHash = entry['surfaceHash']
    const shadowed = entry['shadowed']
    if (!isCount(head)) return undefined
    if (typeof surfaceHash !== 'string' || surfaceHash === '') return undefined
    if (!Array.isArray(shadowed)) return undefined
    const seqs: number[] = []
    for (const seq of shadowed) {
      if (!isCount(seq)) return undefined
      seqs.push(seq)
    }
    conversation = { shadowed: seqs, head, surfaceHash }
  }
  if (files === undefined && conversation === undefined) return undefined
  return {
    turn,
    at,
    ...(files === undefined ? {} : { files }),
    ...(conversation === undefined ? {} : { conversation }),
  }
}

/** Load-and-validate one stored session record. */
function parseSessionRecord(value: unknown, sessionId: string): SessionRecord {
  const empty: SessionRecord = { version: 1, sessionId, checkpoints: [] }
  if (typeof value !== 'object' || value === null) return empty
  const record = value as Record<string, unknown>
  if (record['version'] !== 1 || record['sessionId'] !== sessionId) return empty
  const raw = record['checkpoints']
  if (!Array.isArray(raw)) return empty
  const checkpoints: Checkpoint[] = []
  for (const entry of raw) {
    const checkpoint = parseCheckpoint(entry)
    if (checkpoint !== undefined) checkpoints.push(checkpoint)
  }
  checkpoints.sort((left, right) => left.turn - right.turn)
  const undo = parseUndo(record['undo'])
  return { version: 1, sessionId, checkpoints, ...(undo === undefined ? {} : { undo }) }
}

/** Checkpoint index for one plugin storage directory. */
export class CheckpointStore {
  private readonly sessionsDir: string
  private readonly workspacesDir: string

  /**
   * @param root - plugin storage directory.
   * @param retentionDays - days a session index is retained.
   * @param logger - warning sink.
   */
  constructor(
    root: string,
    private readonly retentionDays: number,
    private readonly logger: LoggerLike,
  ) {
    this.sessionsDir = join(root, 'sessions')
    this.workspacesDir = join(root, 'workspaces')
  }

  /** Read one session record, or an empty record when absent or malformed. */
  async load(sessionId: string): Promise<SessionRecord> {
    const value = await readJsonFile(this.fileOf(sessionId))
    if (value === undefined) return { version: 1, sessionId, checkpoints: [] }
    return parseSessionRecord(value, sessionId)
  }

  /** Read one turn's checkpoint. */
  async checkpoint(sessionId: string, turn: number): Promise<Checkpoint | undefined> {
    return (await this.load(sessionId)).checkpoints.find(checkpoint => checkpoint.turn === turn)
  }

  /** Insert or replace one turn's checkpoint. Callers serialize per session. */
  async saveCheckpoint(sessionId: string, checkpoint: Checkpoint): Promise<void> {
    const record = await this.load(sessionId)
    const checkpoints = record.checkpoints.filter(entry => entry.turn !== checkpoint.turn)
    checkpoints.push(checkpoint)
    checkpoints.sort((left, right) => left.turn - right.turn)
    await writeJsonAtomic(this.fileOf(sessionId), {
      version: 1,
      sessionId,
      checkpoints,
      ...(record.undo === undefined ? {} : { undo: record.undo }),
    })
  }

  /** Read the last undoable rewind, when one was recorded. */
  async loadUndo(sessionId: string): Promise<UndoRecord | undefined> {
    return (await this.load(sessionId)).undo
  }

  /** Replace the undo record. Callers serialize per session. */
  async saveUndo(sessionId: string, undo: UndoRecord): Promise<void> {
    const record = await this.load(sessionId)
    await writeJsonAtomic(this.fileOf(sessionId), {
      version: 1,
      sessionId,
      checkpoints: record.checkpoints,
      undo,
    })
  }

  /** Drop the undo record after a successful undo. */
  async clearUndo(sessionId: string): Promise<void> {
    const record = await this.load(sessionId)
    if (record.undo === undefined) return
    await writeJsonAtomic(this.fileOf(sessionId), { version: 1, sessionId, checkpoints: record.checkpoints })
  }

  /**
   * Drop indexes older than the retention window, then remove object stores
   * that no surviving index references.
   * @param now - epoch milliseconds used as the cutoff.
   */
  async prune(now = Date.now()): Promise<void> {
    const cutoff = now - this.retentionDays * DAY_MS
    const referenced = new Set<string>()
    let entries: string[]
    try {
      entries = await readdir(this.sessionsDir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue
      const path = join(this.sessionsDir, entry)
      let mtime: number
      try {
        mtime = (await stat(path)).mtimeMs
      } catch {
        continue
      }
      if (mtime < cutoff) {
        await unlink(path).catch(() => {})
        continue
      }
      const value = await readJsonFile(path)
      const sessionId = typeof value === 'object' && value !== null && typeof (value as { sessionId?: unknown }).sessionId === 'string'
        ? (value as { sessionId: string }).sessionId
        : ''
      const record = parseSessionRecord(value, sessionId)
      for (const checkpoint of record.checkpoints) referenced.add(checkpoint.workspaceKey)
      if (record.undo?.files !== undefined) referenced.add(workspaceKey(record.undo.files.repoRoot))
    }
    let workspaces: string[]
    try {
      workspaces = await readdir(this.workspacesDir)
    } catch {
      return
    }
    for (const entry of workspaces) {
      if (referenced.has(entry)) continue
      const path = join(this.workspacesDir, entry)
      try {
        if ((await stat(path)).mtimeMs >= cutoff) continue
      } catch {
        continue
      }
      await removePath(path).catch((error: unknown) => {
        this.logger.warn(`rewind: could not remove unused object store ${path}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  }

  /** Absolute index file for one session. */
  private fileOf(sessionId: string): string {
    return join(this.sessionsDir, `${sessionFileName(sessionId)}.json`)
  }
}
