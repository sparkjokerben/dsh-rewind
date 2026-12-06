/** Turn-start snapshot queue, settle, and failure tests with a fake store and Git face. */
import { describe, expect, it, vi } from 'vitest'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { Git } from './git/runner.js'
import type { GitWorkspace, WorkspaceResolver } from './git/workspace.js'
import { SnapshotRecorder } from './recorder.js'
import type { Checkpoint } from './types.js'

const logger = { info: vi.fn(), warn: vi.fn() }

/** Minimal session shape the recorder reads. */
function makeSession(id: string, header: Record<string, unknown> = {}): Session {
  return {
    id,
    header: { cwd: '/work/demo', ...header },
  } as unknown as Session
}

/** One turn/start event. */
function turnStart(turn: number): SessionEvent {
  return { type: 'turn/start', data: { turn }, seq: turn, time: 1_800_000_000_000 + turn } as unknown as SessionEvent
}

/** Fake Git face; the recorder's injected snapshot never runs a command. */
const git: Git = { run: async () => ({ exitCode: 0, stdout: '', stderr: '', truncated: false }) }

/** Workspace returned by the fake resolver. */
const workspace: GitWorkspace = {
  root: '/work/demo',
  gitDir: '/work/demo/.git',
  scratch: '/storage/workspaces/key',
  env: {},
  excludes: [],
}

/** Capture saved checkpoints. */
function makeStore() {
  const saved: Checkpoint[] = []
  return {
    saved,
    saveCheckpoint: vi.fn(async (_sessionId: string, checkpoint: Checkpoint) => { saved.push(checkpoint) }),
  }
}

/** Build one recorder with the given overrides. */
function makeRecorder(options: {
  store: ReturnType<typeof makeStore>
  snapshot?: () => Promise<string>
  workspaces?: Partial<WorkspaceResolver>
  workingDirectory?: { get(session: Session): string }
}) {
  const resolver = {
    forCwd: vi.fn(async () => workspace),
    forRoot: vi.fn(async () => workspace),
    ...options.workspaces,
  } as unknown as WorkspaceResolver
  const recorder = new SnapshotRecorder({
    store: options.store as never,
    workspaces: resolver,
    git: async () => git,
    workingDirectory: options.workingDirectory,
    logger,
    lifetime: new AbortController().signal,
    snapshot: options.snapshot === undefined
      ? async () => 'a'.repeat(40)
      : async () => options.snapshot!(),
  })
  return { recorder, resolver }
}

describe('SnapshotRecorder', () => {
  it('records a complete checkpoint at turn start', async () => {
    const store = makeStore()
    const { recorder } = makeRecorder({ store })
    const session = makeSession('session-a')
    recorder.observe(session, turnStart(1))
    await recorder.settleFor({ agent: { session } })
    expect(store.saved).toHaveLength(1)
    expect(store.saved[0]).toMatchObject({ turn: 1, complete: true, repoRoot: workspace.root, beforeTree: 'a'.repeat(40) })
  })

  it('holds tools until the baseline settles', async () => {
    const store = makeStore()
    let release: (tree: string) => void = () => {}
    const gate = new Promise<string>((resolve) => { release = resolve })
    const { recorder } = makeRecorder({ store, snapshot: () => gate })
    const session = makeSession('session-a')
    recorder.observe(session, turnStart(1))
    let settled = false
    const waiting = recorder.settleFor({ agent: { session } }).then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    release('b'.repeat(40))
    await waiting
    expect(settled).toBe(true)
    expect(store.saved[0]?.beforeTree).toBe('b'.repeat(40))
  })

  it('records an incomplete checkpoint when the baseline fails', async () => {
    const store = makeStore()
    const { recorder } = makeRecorder({ store, snapshot: async () => { throw new Error('git exploded') } })
    const session = makeSession('session-a')
    recorder.observe(session, turnStart(1))
    await recorder.settleFor({ agent: { session } })
    expect(store.saved[0]).toMatchObject({ complete: false, reason: 'git exploded' })
    expect(logger.warn).toHaveBeenCalled()
  })

  it('skips subagent sessions and settles child tools on the parent baseline', async () => {
    const store = makeStore()
    const { recorder } = makeRecorder({ store })
    const parent = makeSession('session-parent')
    const child = makeSession('session-child', { origin: 'subagent', parentSession: 'session-parent', delegationDepth: 1 })
    recorder.observe(parent, turnStart(1))
    recorder.observe(child, turnStart(1))
    await recorder.settleFor({ agent: { session: child } })
    expect(store.saved).toHaveLength(1)
    expect(store.saved[0]?.turn).toBe(1)
  })

  it('uses the configured working directory and ignores repeated turn numbers', async () => {
    const store = makeStore()
    const { recorder } = makeRecorder({
      store,
      workingDirectory: { get: () => '/work/other' },
    })
    const session = makeSession('session-a')
    recorder.observe(session, turnStart(1))
    await recorder.settleFor({ agent: { session } })
    recorder.observe(session, turnStart(1))
    await recorder.settleFor({ agent: { session } })
    expect(store.saved).toHaveLength(1)
    expect(store.saved[0]?.cwd).toBe('/work/other')
  })

  it('records "not inside a git repository" as an incomplete checkpoint', async () => {
    const store = makeStore()
    const { recorder } = makeRecorder({ store, workspaces: { forCwd: vi.fn(async () => null) } })
    const session = makeSession('session-a')
    recorder.observe(session, turnStart(1))
    await recorder.settleFor({ agent: { session } })
    expect(store.saved[0]).toMatchObject({ complete: false })
    expect(store.saved[0]?.reason).toMatch(/git repository/)
  })

  it('drops a disposed session and aborts its pending baseline', async () => {
    const store = makeStore()
    let release: (tree: string) => void = () => {}
    const gate = new Promise<string>((resolve) => { release = resolve })
    const { recorder } = makeRecorder({ store, snapshot: () => gate })
    const session = makeSession('session-a')
    recorder.observe(session, turnStart(1))
    recorder.forget(session)
    release('c'.repeat(40))
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(store.saved).toHaveLength(0)
  })
})
