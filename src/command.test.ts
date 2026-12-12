/** `/rewind` grammar, guards, and end-to-end file + conversation rewind tests. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandInvocation } from '@deepseek-ai/dsh-commands'
import { createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { adoptSessionEvent, KNOWN_SESSION_EVENT_TYPES, Session, type SessionEvent, type SessionId, type SessionSeq } from '@deepseek-ai/dsh-session'
import { assertReleasedV4Relationships } from '@deepseek-ai/dsh-session-format-v3-to-v4'
import { deriveTurns, runRewindCommand, type RewindCommandDeps } from './command.js'
import { appendReplay } from './replay.js'
import type { LlmLike, TokenMeterLike } from './compaction.js'
import type { CheckpointStore } from './store.js'
import type { Checkpoint, UndoRecord } from './types.js'
import type { WorkspaceResolver } from './git/workspace.js'
import { locateWorkspace } from './git/workspace.js'
import { snapshotTree } from './git/snapshot.js'
import { workspaceKey } from './paths.js'
import type { Git } from './git/runner.js'
import { commitFile, initRepo, NodeGit, rewriteFile, tempDir } from '../test/git-support.js'

const T0 = 1_800_000_000_000
const logger = { info: vi.fn(), warn: vi.fn() }
const config = {
  enabled: true,
  storageDir: '/tmp/does-not-matter',
  timeoutMs: 30_000,
  outputMaxBytes: 8 * 1024 * 1024,
  maxPathsPerRestore: 1_000,
  retentionDays: 30,
}

/** LLM stream yielding text and a terminal stop. */
function fakeLlm(text = '## Summary\n- condensed'): LlmLike {
  return {
    stream: async function* () {
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

/** Token meter over the session's current surface. */
function fakeMeter(): TokenMeterLike {
  return {
    measure: session => ({
      nodes: session.surface.nodes.map(seq => ({ seq, tokens: 20, heuristicTokens: 12 })),
    }),
    estimateMessage: () => 7,
  }
}

/** One appended user message event. */
function userEvent(seq: number, time: number, text: string): unknown {
  return {
    type: 'user/message',
    seq,
    time,
    data: createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }),
    surfaceOp: 'append',
  }
}

/** Two completed turns. */
function twoTurns(): unknown[] {
  return [
    { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
    userEvent(1, T0 + 1, 'first prompt'),
    { type: 'turn/end', seq: 2, time: T0 + 2, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 3, time: T0 + 3, data: { turn: 2 } },
    userEvent(4, T0 + 4, 'second prompt'),
    { type: 'turn/end', seq: 5, time: T0 + 5, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
}

/** Build one live session from synthetic events. */
function makeSession(events: unknown[] = twoTurns(), header: Record<string, unknown> = {}): Session {
  const session = Session.create('session-cmd' as SessionId, events as readonly SessionEvent[])
  return Object.assign(session, { header: { ...session.header, cwd: '/work/demo', ...header } })
}

/** Assert the live log still passes the reload-time relationship validator. */
function assertReloadable(session: Session): void {
  const events = session.snapshotEvents().map(event => adoptSessionEvent(structuredClone(event)))
  assertReleasedV4Relationships({
    header: session.header,
    inheritedEventCount: 0,
    events,
  } as never, KNOWN_SESSION_EVENT_TYPES)
}

/** Fake command invocation bound to a session and agent state. */
function makeInvocation(session: Session, rawInput: string, status: 'idle' | 'running' = 'idle') {
  let lastTurn = 0
  for (const event of session.snapshotEvents()) {
    if (event.type === 'turn/start') lastTurn = Math.max(lastTurn, event.data.turn)
  }
  const phase: { kind: string; lastTurn: number; turn?: number } = { kind: 'idle', lastTurn }
  const runMaintenance = vi.fn(async (task: (signal: AbortSignal) => Promise<unknown>) => {
    phase.kind = 'maintenance'
    try {
      return await task(new AbortController().signal)
    } finally {
      phase.kind = 'idle'
    }
  })
  const agent = {
    session, status, phase, runMaintenance,
    options: { provider: 'test-provider', model: 'test-model' },
  } as unknown as Agent
  const invocation = {
    commandId: 'command-1',
    agent,
    rawInput,
    attachments: [],
    signal: new AbortController().signal,
  } as unknown as CommandInvocation
  return { invocation, runMaintenance, phase }
}

/** Build command dependencies with fake store/workspace overrides. */
function makeDeps(events: readonly SessionEvent[], overrides: {
  checkpoint?: Checkpoint | undefined
  checkpoints?: Checkpoint[]
  undo?: UndoRecord
  git?: Git | null
  workspaces?: Partial<WorkspaceResolver>
  config?: Partial<typeof config>
  llm?: LlmLike
  tokenMeter?: TokenMeterLike
} = {}): RewindCommandDeps & {
  observe: ReturnType<typeof vi.fn>
  savedUndo: UndoRecord[]
  undoState: { current: UndoRecord | undefined; cleared: number }
} {
  const checkpoints = overrides.checkpoints ?? (overrides.checkpoint === undefined ? [] : [overrides.checkpoint])
  const savedUndo: UndoRecord[] = []
  const undoState: { current: UndoRecord | undefined; cleared: number } = {
    current: overrides.undo,
    cleared: 0,
  }
  const store = {
    checkpoint: vi.fn(async () => overrides.checkpoint),
    load: vi.fn(async () => ({
      version: 1,
      sessionId: 'session-cmd',
      checkpoints,
      ...(undoState.current === undefined ? {} : { undo: undoState.current }),
    })),
    loadUndo: vi.fn(async () => undoState.current),
    saveUndo: vi.fn(async (_sessionId: string, undo: UndoRecord) => {
      undoState.current = undo
      savedUndo.push(undo)
    }),
    clearUndo: vi.fn(async () => {
      undoState.current = undefined
      undoState.cleared += 1
    }),
  } as unknown as CheckpointStore
  const observe = vi.fn(async () => ({ events, dispose: vi.fn() }))
  const workspaces = {
    forCwd: vi.fn(async () => null),
    forRoot: vi.fn(async () => null),
    ...overrides.workspaces,
  } as unknown as WorkspaceResolver
  return {
    config: { ...config, ...overrides.config },
    store,
    workspaces,
    git: async () => overrides.git === undefined ? null : overrides.git,
    llm: () => overrides.llm,
    tokenMeter: () => overrides.tokenMeter,
    observe,
    logger,
    savedUndo,
    undoState,
  }
}

describe('deriveTurns', () => {
  it('folds turn starts, human prompt previews, and turn ends', () => {
    const session = makeSession()
    const turns = deriveTurns(session.snapshotEvents())
    expect(turns.map(turn => turn.turn)).toEqual([1, 2])
    expect(turns[0]).toMatchObject({ prompt: 'first prompt', ended: true })
    expect(turns[1]).toMatchObject({ prompt: 'second prompt', ended: true })
  })
})

describe('deriveTurns', () => {
  it('skips the internal replay turn and its copied prompts', () => {
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'first prompt'),
      { type: 'turn/end', seq: 2, time: T0 + 2, data: { turn: 1 } },
      { type: 'turn/start', seq: 3, time: T0 + 3, data: { turn: 2, rewindReplay: true } },
      { type: 'step/start', seq: 4, time: T0 + 4, data: { turn: 2, step: 1 } },
      userEvent(5, T0 + 5, 'copied prompt'),
      { type: 'step/end', seq: 6, time: T0 + 6, data: { turn: 2, step: 1 } },
      { type: 'turn/end', seq: 7, time: T0 + 7, data: { turn: 2 } },
      { type: 'turn/start', seq: 8, time: T0 + 8, data: { turn: 3 } },
      userEvent(9, T0 + 9, 'third prompt'),
      { type: 'turn/end', seq: 10, time: T0 + 10, data: { turn: 3 } },
    ]
    expect(deriveTurns(events as unknown as SessionEvent[]).map(fact => [fact.turn, fact.prompt]))
      .toEqual([[1, 'first prompt'], [3, 'third prompt']])
  })
})

describe('runRewindCommand', () => {
  it('prints usage for a bare invocation', async () => {
    const { invocation } = makeInvocation(makeSession(), '')
    const result = await runRewindCommand(makeDeps([]), invocation)
    expect(result.kind).toBe('success')
    expect(result.kind === 'success' ? result.text : '').toContain('/rewind apply')
  })

  it('lists turns with checkpoint availability', async () => {
    const session = makeSession()
    const deps = makeDeps(session.snapshotEvents(), {
      checkpoint: {
        turn: 2, at: T0 + 3, cwd: '/work/demo', repoRoot: '/work/demo',
        workspaceKey: 'k', beforeTree: 'a'.repeat(40), complete: true,
      },
    })
    const { invocation } = makeInvocation(session, 'list --json')
    const result = await runRewindCommand(deps, invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
      turns: Array<{ turn: number; prompt: string; checkpoint: string }>
    }
    expect(payload.turns.map(turn => turn.turn)).toEqual([1, 2])
    expect(payload.turns[1]).toMatchObject({ prompt: 'second prompt', checkpoint: 'ready' })
    expect(payload.turns[0]?.checkpoint).toBe('missing')
  })

  it('refuses a running turn without cancelling it', async () => {
    const session = makeSession()
    const { invocation, runMaintenance } = makeInvocation(session, 'apply 1', 'running')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('error')
    expect(runMaintenance).not.toHaveBeenCalled()
  })

  it('refuses subagent sessions', async () => {
    const session = makeSession(twoTurns(), { origin: 'subagent', delegationDepth: 1 })
    const { invocation } = makeInvocation(session, 'apply 1')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/top-level/)
  })

  it('reports a missing file checkpoint without rewinding the conversation', async () => {
    const session = makeSession()
    const { invocation } = makeInvocation(session, 'apply 2 --files --conversation')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('error')
    expect(session.surface.nodes).toHaveLength(2)
  })

  it('rewinds the conversation in place when only the conversation is requested', async () => {
    const session = makeSession()
    const { invocation } = makeInvocation(session, 'apply 2 --conversation --json')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
      conversation: { changed: boolean; replaced: number }
      prompt?: string
    }
    expect(payload.conversation).toEqual({ changed: true, replaced: 1 })
    expect(payload.prompt).toBe('second prompt')
    expect(session.surface.nodes).toHaveLength(2)
    const cut = session.eventAt(session.surface.nodes[1]!)
    expect(cut?.type).toBe('developer/message')
    expect(cut?.seq).toBe(session.seq - 3)
    expect(session.snapshotEvents().filter(event => event.type === 'turn/start').at(-1)?.data)
      .toMatchObject({ turn: 3, rewindReplay: true })
    assertReloadable(session)
  })

  it('refuses to rewind the conversation onto an already hidden turn', async () => {
    const session = makeSession()
    const first = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 2 --conversation').invocation)
    expect(first.kind).toBe('success')
    const nodesAfterFirst = session.surface.nodes.length
    const second = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 2 --conversation').invocation)
    expect(second.kind).toBe('error')
    expect(second.kind === 'error' ? second.text : '').toMatch(/already hidden/)
    expect(session.surface.nodes).toHaveLength(nodesAfterFirst)
    const earlier = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 1 --conversation').invocation)
    expect(earlier.kind).toBe('success')
  })

  it('restores files and truncates the conversation in one maintenance task', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    await commitFile(repo, 'b.txt', 'bee\n', 'second')
    const storageDir = await tempDir('dsh-rewind-store-')
    const git = new NodeGit()
    const workspace = await locateWorkspace(git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
    if (workspace === null) throw new Error('repo not located')
    const beforeTree = await snapshotTree(git, workspace, repo.signal)
    await rewriteFile(repo, 'a.txt', 'two\n')
    await writeFile(join(repo.root, 'b.txt'), 'changed\n')
    await writeFile(join(repo.root, 'c.txt'), 'new\n')

    const session = makeSession(twoTurns(), { cwd: repo.root })
    const checkpoint: Checkpoint = {
      turn: 2,
      at: T0 + 3,
      cwd: repo.root,
      repoRoot: repo.root,
      workspaceKey: workspaceKey(repo.root),
      beforeTree,
      complete: true,
    }
    const deps = makeDeps(session.snapshotEvents(), {
      checkpoint,
      git,
      workspaces: { forRoot: async () => workspace },
    })
    const { invocation, runMaintenance } = makeInvocation(session, 'apply 2 --files --conversation --json')
    const result = await runRewindCommand(deps, invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
      files: { restored: number; deleted: number; paths: string[] }
      conversation: { changed: boolean }
    }
    expect(payload.files).toMatchObject({ restored: 2, deleted: 1 })
    expect(payload.conversation.changed).toBe(true)
    expect(await readFile(join(repo.root, 'a.txt'), 'utf8')).toBe('one\n')
    expect(await readFile(join(repo.root, 'b.txt'), 'utf8')).toBe('bee\n')
    await expect(readFile(join(repo.root, 'c.txt'), 'utf8')).rejects.toThrow()
    expect(runMaintenance).toHaveBeenCalledTimes(1)
    expect(session.surface.nodes).toHaveLength(2)
  })

  it('does not write anything in a dry run', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    const storageDir = await tempDir('dsh-rewind-store-')
    const git = new NodeGit()
    const workspace = await locateWorkspace(git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
    if (workspace === null) throw new Error('repo not located')
    const beforeTree = await snapshotTree(git, workspace, repo.signal)
    await rewriteFile(repo, 'a.txt', 'two\n')

    const session = makeSession(twoTurns(), { cwd: repo.root })
    const deps = makeDeps(session.snapshotEvents(), {
      checkpoint: {
        turn: 2, at: T0 + 3, cwd: repo.root, repoRoot: repo.root,
        workspaceKey: workspaceKey(repo.root), beforeTree, complete: true,
      },
      git,
      workspaces: { forRoot: async () => workspace },
    })
    const { invocation } = makeInvocation(session, 'apply 2 --files --conversation --dry-run --json')
    const result = await runRewindCommand(deps, invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as { dryRun: boolean }
    expect(payload.dryRun).toBe(true)
    expect(await readFile(join(repo.root, 'a.txt'), 'utf8')).toBe('two\n')
    expect(session.surface.nodes).toHaveLength(2)
  })

  it('refuses to exceed the path limit and leaves the conversation intact', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    await commitFile(repo, 'b.txt', 'bee\n', 'second')
    const storageDir = await tempDir('dsh-rewind-store-')
    const git = new NodeGit()
    const workspace = await locateWorkspace(git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
    if (workspace === null) throw new Error('repo not located')
    const beforeTree = await snapshotTree(git, workspace, repo.signal)
    await rewriteFile(repo, 'a.txt', 'two\n')
    await rewriteFile(repo, 'b.txt', 'two\n')

    const session = makeSession(twoTurns(), { cwd: repo.root })
    const deps = makeDeps(session.snapshotEvents(), {
      checkpoint: {
        turn: 2, at: T0 + 3, cwd: repo.root, repoRoot: repo.root,
        workspaceKey: workspaceKey(repo.root), beforeTree, complete: true,
      },
      git,
      workspaces: { forRoot: async () => workspace },
      config: { maxPathsPerRestore: 1 },
    })
    const { invocation } = makeInvocation(session, 'apply 2 --files --conversation')
    const result = await runRewindCommand(deps, invocation)
    expect(result.kind).toBe('error')
    expect(session.surface.nodes).toHaveLength(2)
  })

  it('turns a maintenance rejection into an error result', async () => {
    const session = makeSession()
    const { invocation, runMaintenance } = makeInvocation(session, 'apply 1 --conversation')
    runMaintenance.mockImplementation(() => { throw new Error('already busy') })
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/already busy/)
  })

  it('rejects unknown flags', async () => {
    const session = makeSession()
    const { invocation } = makeInvocation(session, 'apply 1 --nope')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toContain('Usage')
  })

  it('rejects mixed or duplicated modes', async () => {
    const session = makeSession()
    for (const line of ['apply 2 --compact-before --files', 'apply 2 --compact-before --compact-after']) {
      const result = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, line).invocation)
      expect(result.kind).toBe('error')
      expect(result.kind === 'error' ? result.text : '').toContain('Usage')
    }
  })

  it('lists the per-turn file state and marks condensed turns', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    const storageDir = await tempDir('dsh-rewind-store-')
    const git = new NodeGit()
    const workspace = await locateWorkspace(git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
    if (workspace === null) throw new Error('repo not located')
    const beforeTree = await snapshotTree(git, workspace, repo.signal)
    const session = makeSession(twoTurns(), { cwd: repo.root })
    const checkpoint: Checkpoint = {
      turn: 2, at: T0 + 3, cwd: repo.root, repoRoot: repo.root,
      workspaceKey: workspaceKey(repo.root), beforeTree, complete: true,
    }
    const deps = makeDeps(session.snapshotEvents(), { checkpoint, git, workspaces: { forRoot: async () => workspace } })
    const read = async () => {
      const result = await runRewindCommand(deps, makeInvocation(session, 'list --json').invocation)
      return JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
        turns: Array<{ turn: number; files: string; compacted: boolean }>
      }
    }
    expect((await read()).turns[1]).toMatchObject({ turn: 2, files: 'none' })
    await rewriteFile(repo, 'a.txt', 'two\n')
    expect((await read()).turns[1]).toMatchObject({ turn: 2, files: 'changed' })
  })

  it('returns only picker fields for a brief list', async () => {
    const session = makeSession()
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'list --json --brief').invocation)
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
      turns: Array<Record<string, unknown>>
    }
    expect(payload.turns[0]).toEqual({ turn: 1, files: 'missing', hidden: false, compacted: false })
  })

  it('previews a compaction range without calling the model', async () => {
    const session = makeSession()
    const { invocation, runMaintenance } = makeInvocation(session, 'apply 2 --compact-after --dry-run --json')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
      dryRun: boolean
      compact: { direction: string; items: number; tokens?: number }
    }
    expect(payload).toMatchObject({ dryRun: true, compact: { direction: 'after', items: 1 } })
    expect(payload.compact.tokens).toBeUndefined()
    expect(runMaintenance).toHaveBeenCalledTimes(1)
    expect(session.surface.nodes).toEqual([1, 4])
  })

  it('condenses the selected side and hides the shadowed turns from the list', async () => {
    const session = makeSession()
    const deps = makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    const result = await runRewindCommand(deps, makeInvocation(session, 'apply 2 --compact-before --json').invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as {
      compact: { direction: string; items: number; tokens: number; summaryTokens: number }
    }
    expect(payload.compact).toMatchObject({ direction: 'before', items: 1, tokens: 12, summaryTokens: 7 })
    expect(session.surface.nodes).toHaveLength(2)
    const listed = await runRewindCommand(
      makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() }),
      makeInvocation(session, 'list --json').invocation,
    )
    const rows = JSON.parse(listed.kind === 'success' ? listed.text ?? '{}' : '{}') as {
      turns: Array<{ turn: number; compacted: boolean }>
    }
    expect(rows.turns.find(row => row.turn === 1)?.compacted).toBe(true)
    expect(rows.turns.find(row => row.turn === 2)?.compacted).toBe(false)
  })

  it('drops old rewind markers from the rebuilt prefix', async () => {
    const marker = createUserMessage({
      content: [{ type: 'text', text: 'OLD REWIND MARKER' }],
      source: { kind: 'rewind-checkpoint', turn: 2, at: T0 + 9 },
    })
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'first prompt'),
      { type: 'turn/end', seq: 2, time: T0 + 2, data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'turn/start', seq: 3, time: T0 + 3, data: { turn: 2 } },
      userEvent(4, T0 + 4, 'second prompt'),
      { type: 'turn/end', seq: 5, time: T0 + 5, data: { turn: 2, reason: { kind: 'completed' } } },
      { type: 'turn/start', seq: 6, time: T0 + 6, data: { turn: 3 } },
      userEvent(7, T0 + 7, 'third prompt'),
      { type: 'turn/end', seq: 8, time: T0 + 8, data: { turn: 3, reason: { kind: 'completed' } } },
      { type: 'user/message', seq: 9, time: T0 + 9, surfaceOp: { op: 'replace', startSeq: 4, endSeq: 7 }, sourceEventSeqs: [4, 7], data: marker },
      { type: 'turn/start', seq: 10, time: T0 + 10, data: { turn: 4 } },
      userEvent(11, T0 + 11, 'fourth prompt'),
      { type: 'turn/end', seq: 12, time: T0 + 12, data: { turn: 4, reason: { kind: 'completed' } } },
    ]
    const session = makeSession(events)
    expect(JSON.stringify(session.deriveMessages())).toContain('OLD REWIND MARKER')
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 4 --conversation').invocation)
    expect(result.kind).toBe('success')
    const messages = session.deriveMessages()
    expect(messages.map(message => message.role)).toEqual(['user'])
    expect(JSON.stringify(messages[0]!.content)).toContain('first prompt')
    expect(JSON.stringify(messages)).not.toContain('OLD REWIND MARKER')
    expect(session.surface.nodes).toHaveLength(2)
    assertReloadable(session)
  })

  it('falls back to the cut node when the target has no earlier messages', async () => {
    const session = makeSession()
    const deps = makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    const first = await runRewindCommand(deps, makeInvocation(session, 'apply 2 --compact-before').invocation)
    expect(first.kind).toBe('success')
    const again = await runRewindCommand(
      makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() }),
      makeInvocation(session, 'apply 1 --conversation').invocation,
    )
    expect(again.kind).toBe('success')
    expect(session.surface.nodes).toHaveLength(1)
    const cut = session.eventAt(session.surface.nodes[0]!)
    expect(cut?.type).toBe('developer/message')
    expect(cut?.type === 'developer/message'
      ? (cut.data.message.source as { kind: string; turn: number; cut: number })
      : {}).toMatchObject({ kind: 'rewind-cut', turn: 1, cut: 0 })
    expect(session.deriveMessages()).toEqual([])
    const files = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 1 --files').invocation)
    expect(files.kind).toBe('error')
    expect(files.kind === 'error' ? files.text : '').toMatch(/checkpoint/)
  })

  it('replays the pre-compaction prefix with fresh message copies', async () => {
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'first prompt'),
      { type: 'turn/end', seq: 2, time: T0 + 2, data: { turn: 1 } },
      { type: 'turn/start', seq: 3, time: T0 + 3, data: { turn: 2 } },
      userEvent(4, T0 + 4, 'second prompt'),
      { type: 'turn/end', seq: 5, time: T0 + 5, data: { turn: 2 } },
      { type: 'turn/start', seq: 6, time: T0 + 6, data: { turn: 3 } },
      userEvent(7, T0 + 7, 'third prompt'),
      { type: 'turn/end', seq: 8, time: T0 + 8, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    const compacted = await runRewindCommand(deps(), makeInvocation(session, 'apply 3 --compact-before').invocation)
    expect(compacted.kind).toBe('success')
    const replayed = await runRewindCommand(deps(), makeInvocation(session, 'apply 2 --conversation').invocation)
    expect(replayed.kind).toBe('success')
    // An empty cut replaces the compacted tail; the rebuilt prompt is an
    // append-surface copy the native Chat can render.
    expect(session.surface.nodes).toHaveLength(2)
    const messages = session.deriveMessages()
    expect(messages.map(message => message.role)).toEqual(['user'])
    expect(JSON.stringify(messages[0]!.content)).toContain('first prompt')
    const head = session.eventAt(session.surface.nodes[0]!)!
    expect(head.type).toBe('developer/message')
    expect(head.type === 'developer/message'
      ? (head.data.message.source as { kind: string; turn: number; cut: number })
      : {}).toMatchObject({ kind: 'rewind-cut', turn: 2, cut: 3 })
    const copy = session.snapshotEvents().at(-3)!
    expect(copy.type).toBe('user/message')
    expect((copy.data as { source: { kind: string } }).source).toMatchObject({ kind: 'user' })
    expect(copy.surfaceOp).toBe('append')
    assertReloadable(session)
  })

  it('puts each copied source turn in its own envelope step', async () => {
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'first prompt'),
      { type: 'step/start', seq: 2, time: T0 + 2, data: { turn: 1, step: 1 } },
      { type: 'assistant/message', seq: 3, time: T0 + 3, surfaceOp: 'append' as const, data: {
        turn: 1, step: 1,
        message: createAssistantMessage({ content: [{ type: 'text', text: 'first answer' }], source: { provider: 'test-provider', model: 'test-model' } }),
        stream: [],
      } },
      { type: 'step/end', seq: 4, time: T0 + 4, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 5, time: T0 + 5, data: { turn: 1 } },
      { type: 'turn/start', seq: 6, time: T0 + 6, data: { turn: 2 } },
      userEvent(7, T0 + 7, 'second prompt'),
      { type: 'step/start', seq: 8, time: T0 + 8, data: { turn: 2, step: 1 } },
      { type: 'assistant/message', seq: 9, time: T0 + 9, surfaceOp: 'append' as const, data: {
        turn: 2, step: 1,
        message: createAssistantMessage({ content: [{ type: 'text', text: 'second answer' }], source: { provider: 'test-provider', model: 'test-model' } }),
        stream: [],
      } },
      { type: 'step/end', seq: 10, time: T0 + 10, data: { turn: 2, step: 1 } },
      { type: 'turn/end', seq: 11, time: T0 + 11, data: { turn: 2 } },
      { type: 'turn/start', seq: 12, time: T0 + 12, data: { turn: 3 } },
      userEvent(13, T0 + 13, 'third prompt'),
      { type: 'turn/end', seq: 14, time: T0 + 14, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 2 --compact-before').invocation)).kind).toBe('success')
    const rewound = makeInvocation(session, 'apply 3 --conversation')
    expect((await runRewindCommand(deps(), rewound.invocation)).kind).toBe('success')
    const appended = session.snapshotEvents()
    const synthetic = appended
      .filter(event => event.type === 'turn/start' && (event.data as { rewindReplay?: boolean }).rewindReplay === true).at(-1)! as SessionEvent
    const turn = (synthetic.data as { turn: number }).turn
    const steps = appended
      .filter(event => event.type === 'step/start' && (event.data as { turn?: number }).turn === turn)
      .map(event => (event.data as { step: number }).step)
    expect(steps).toEqual([1, 2])
    const copies = appended
      .filter(event => event.type === 'assistant/message'
        && (event.data as { turn?: number }).turn === turn
        && String((event.data as { message: { id: string } }).message.id).startsWith('rewind-replay-'))
      .map(event => (event.data as { step: number }).step)
    expect(copies).toEqual([1, 2])
    const messages = session.deriveMessages()
    expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(JSON.stringify(messages[1]!.content)).toContain('first answer')
    expect(JSON.stringify(messages[3]!.content)).toContain('second answer')
    assertReloadable(session)
  })

  it('keeps copied tool calls inside their source envelope step', async () => {
    const call = (id: string) => ({ type: 'tool-call' as const, id: id as never, name: 'demo', arguments: '{}' })
    const result = (seq: number, callId: string, turn: number) => ({
      type: 'tool/result', seq, time: T0 + seq, surfaceOp: 'append' as const,
      data: { turn, step: 1, message: createToolResultMessage({ callId: callId as never, content: [{ type: 'text', text: 'tool ok' }], isError: false }) },
    })
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'first prompt'),
      { type: 'step/start', seq: 2, time: T0 + 2, data: { turn: 1, step: 1 } },
      { type: 'assistant/message', seq: 3, time: T0 + 3, surfaceOp: 'append' as const, data: {
        turn: 1, step: 1,
        message: createAssistantMessage({ content: [call('call-1')], source: { provider: 'test-provider', model: 'test-model' } }),
        stream: [],
      } },
      { type: 'tool/call', seq: 4, time: T0 + 4, data: { turn: 1, step: 1, callId: 'call-1', name: 'demo', arguments: '{}' } },
      result(5, 'call-1', 1),
      { type: 'step/end', seq: 6, time: T0 + 6, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 7, time: T0 + 7, data: { turn: 1 } },
      { type: 'turn/start', seq: 8, time: T0 + 8, data: { turn: 2 } },
      userEvent(9, T0 + 9, 'second prompt'),
      { type: 'step/start', seq: 10, time: T0 + 10, data: { turn: 2, step: 1 } },
      { type: 'assistant/message', seq: 11, time: T0 + 11, surfaceOp: 'append' as const, data: {
        turn: 2, step: 1,
        message: createAssistantMessage({ content: [call('call-2')], source: { provider: 'test-provider', model: 'test-model' } }),
        stream: [],
      } },
      { type: 'tool/call', seq: 12, time: T0 + 12, data: { turn: 2, step: 1, callId: 'call-2', name: 'demo', arguments: '{}' } },
      result(13, 'call-2', 2),
      { type: 'step/end', seq: 14, time: T0 + 14, data: { turn: 2, step: 1 } },
      { type: 'turn/end', seq: 15, time: T0 + 15, data: { turn: 2 } },
      { type: 'turn/start', seq: 16, time: T0 + 16, data: { turn: 3 } },
      userEvent(17, T0 + 17, 'third prompt'),
      { type: 'turn/end', seq: 18, time: T0 + 18, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 2 --compact-before').invocation)).kind).toBe('success')
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 3 --conversation').invocation)).kind).toBe('success')
    const appended = session.snapshotEvents()
    const synthetic = appended
      .filter(event => event.type === 'turn/start' && (event.data as { rewindReplay?: boolean }).rewindReplay === true).at(-1)! as SessionEvent
    const turn = (synthetic.data as { turn: number }).turn
    const calls = appended
      .filter(event => event.type === 'tool/call' && (event.data as { turn?: number }).turn === turn)
      .map(event => {
        const data = event.data as { callId: string; step: number }
        return [data.callId, data.step]
      })
    expect(calls).toEqual([['call-1', 1], ['call-2', 2]])
    const results = appended
      .filter(event => event.type === 'tool/result' && (event.data as { turn?: number }).turn === turn)
      .map(event => {
        const data = event.data as { message: { toolCallId: string }; step: number }
        return [data.message.toolCallId, data.step]
      })
    expect(results).toEqual([['call-1', 1], ['call-2', 2]])
    expect(session.deriveMessages().map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'user', 'assistant', 'tool'])
    assertReloadable(session)
  })

  it('splits a replay of earlier copies by their ultimate source steps', () => {
    const message = (seq: number, role: 'user' | 'assistant', text: string, id: string, turn?: number, step?: number) => {
      if (role === 'user') {
        return { type: 'user/message', seq, time: T0 + seq, surfaceOp: 'append' as const,
          data: { id, role, content: [{ type: 'text', text }], source: { kind: 'user' } } }
      }
      const assistant = createAssistantMessage({
        content: [{ type: 'text', text }],
        source: { provider: 'test-provider', model: 'test-model' },
      })
      return { type: 'assistant/message', seq, time: T0 + seq, surfaceOp: 'append' as const,
        data: { turn, step, message: { ...assistant, id }, stream: [] } }
    }
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      { type: 'step/start', seq: 1, time: T0 + 1, data: { turn: 1, step: 1 } },
      message(2, 'user', 'prompt 1', 'user-2'),
      message(3, 'assistant', 'answer 1', 'assistant-3', 1, 1),
      { type: 'step/end', seq: 4, time: T0 + 4, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 5, time: T0 + 5, data: { turn: 1 } },
      { type: 'turn/start', seq: 6, time: T0 + 6, data: { turn: 2 } },
      { type: 'step/start', seq: 7, time: T0 + 7, data: { turn: 2, step: 1 } },
      message(8, 'user', 'prompt 2', 'user-8'),
      message(9, 'assistant', 'answer 2', 'assistant-9', 2, 1),
      { type: 'step/end', seq: 10, time: T0 + 10, data: { turn: 2, step: 1 } },
      { type: 'turn/end', seq: 11, time: T0 + 11, data: { turn: 2 } },
      { type: 'compaction/start', seq: 12, time: T0 + 12, data: { compactionId: 'c1', turn: null } },
      { type: 'compaction/summary', seq: 13, time: T0 + 13, data: { compactionId: 'c1', turn: null, summary: [{ type: 'text', text: 'sum' }], shadowedRange: { start: 2, end: 9 }, shadowedSeqs: [2, 3, 8, 9], shadowedTokenCount: 1 } },
      { type: 'user/message', seq: 14, time: T0 + 14,
        surfaceOp: { op: 'replace', startSeq: 2, endSeq: 9 },
        sourceEventSeqs: [2, 3, 8, 9],
        data: { id: 'checkpoint-14', role: 'user', content: [{ type: 'text', text: 'checkpoint' }], source: { kind: 'compact-checkpoint', compactionId: 'c1' } } },
      { type: 'compaction/end', seq: 15, time: T0 + 15, data: { compactionId: 'c1', turn: null } },
      { type: 'turn/start', seq: 16, time: T0 + 16, data: { turn: 3, rewindReplay: true } },
      { type: 'step/start', seq: 17, time: T0 + 17, data: { turn: 3, step: 1 } },
      { type: 'developer/message', seq: 18, time: T0 + 18,
        surfaceOp: { op: 'replace', startSeq: 14, endSeq: 14 },
        sourceEventSeqs: [14],
        data: { turn: 3, step: 1, message: { id: 'rewind-replay-cut-a', role: 'developer', content: [], source: { kind: 'rewind-cut', turn: 2, cut: 6 } } } },
      { type: 'user/message', seq: 19, time: T0 + 19, surfaceOp: 'append',
        data: { id: 'rewind-replay-2-a', role: 'user', content: [{ type: 'text', text: 'prompt 1' }], source: { kind: 'user' } } },
      message(20, 'assistant', 'answer 1', 'rewind-replay-3-b', 3, 1),
      { type: 'user/message', seq: 21, time: T0 + 21, surfaceOp: 'append',
        data: { id: 'rewind-replay-8-c', role: 'user', content: [{ type: 'text', text: 'prompt 2' }], source: { kind: 'user' } } },
      message(22, 'assistant', 'answer 2', 'rewind-replay-9-d', 3, 1),
      { type: 'step/end', seq: 23, time: T0 + 23, data: { turn: 3, step: 1 } },
      { type: 'turn/end', seq: 24, time: T0 + 24, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const before = session.snapshotEvents()
    appendReplay(session, {
      turn: 2,
      cut: 6,
      copies: before.filter(event => event.seq >= 19 && event.seq <= 22),
      shadowed: [18, 19, 20, 21, 22] as SessionSeq[],
    }, T0 + 30)
    const appended = session.snapshotEvents()
    const synthetic = appended
      .filter(event => event.type === 'turn/start' && (event.data as { rewindReplay?: boolean }).rewindReplay === true).at(-1)! as SessionEvent
    const turn = (synthetic.data as { turn: number }).turn
    const steps = appended
      .filter(event => event.type === 'step/start' && (event.data as { turn?: number }).turn === turn)
      .map(event => (event.data as { step: number }).step)
    expect(steps).toEqual([1, 2])
    const copies = appended
      .filter(event => event.type === 'assistant/message'
        && (event.data as { turn?: number }).turn === turn
        && String((event.data as { message: { id: string } }).message.id).startsWith('rewind-replay-'))
      .map(event => (event.data as { step: number }).step)
    expect(copies).toEqual([1, 2])
    expect(session.deriveMessages().map(item => item.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    assertReloadable(session)
  })

  it('replays assistant and tool-result copies with their call pairing', async () => {
    const callId = 'call-1' as never
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'run a tool'),
      { type: 'step/start', seq: 2, time: T0 + 2, data: { turn: 1, step: 1 } },
      { type: 'assistant/message', seq: 3, time: T0 + 3, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createAssistantMessage({
          content: [{ type: 'tool-call', id: callId, name: 'demo', arguments: '{}' }],
          source: { provider: 'test-provider', model: 'test-model' },
        }),
        stream: [],
      } },
      { type: 'tool/call', seq: 4, time: T0 + 4, data: { turn: 1, step: 1, callId, name: 'demo', arguments: '{}' } },
      { type: 'tool/result', seq: 5, time: T0 + 5, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'tool ok' }], isError: false }),
      } },
      { type: 'assistant/message', seq: 6, time: T0 + 6, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: 'finished' }],
          source: { provider: 'test-provider', model: 'test-model' },
        }),
        stream: [],
      } },
      { type: 'step/end', seq: 7, time: T0 + 7, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 8, time: T0 + 8, data: { turn: 1 } },
      { type: 'turn/start', seq: 9, time: T0 + 9, data: { turn: 2 } },
      userEvent(10, T0 + 10, 'second prompt'),
      { type: 'turn/end', seq: 11, time: T0 + 11, data: { turn: 2 } },
      { type: 'turn/start', seq: 12, time: T0 + 12, data: { turn: 3 } },
      userEvent(13, T0 + 13, 'third prompt'),
      { type: 'turn/end', seq: 14, time: T0 + 14, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 3 --compact-before').invocation)).kind).toBe('success')
    const rewound = makeInvocation(session, 'apply 2 --conversation')
    expect((await runRewindCommand(deps(), rewound.invocation)).kind).toBe('success')
    // The loop's in-memory cursor must pass the internal turn, so the next
    // real turn opens at 5 and the stored log stays reloadable.
    expect(rewound.phase.lastTurn).toBe(4)
    session.append([
      ['turn/start', { turn: 5 }],
      ['turn/end', { turn: 5, reason: { kind: 'completed' } }],
    ] as never)
    const messages = session.deriveMessages()
    expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(JSON.stringify(messages[2]!.content)).toContain('tool ok')
    expect(JSON.stringify(messages[1]!.content)).toContain('demo')
    assertReloadable(session)
    // The copies live inside one tagged internal turn, with their call pairing.
    const synthetic = session.snapshotEvents()
      .filter(event => event.type === 'turn/start' && (event.data as { rewindReplay?: boolean }).rewindReplay === true).at(-1)!
    expect(synthetic.data).toMatchObject({ turn: 4, rewindReplay: true })
    expect(session.snapshotEvents()
      .filter(event => event.type === 'tool/call' && event.data.turn === 4)
      .map(event => event.data))
      .toEqual([{ turn: 4, step: 1, callId: 'call-1', name: 'demo', arguments: '{}' }])
    // The picker never offers the internal turn.
    const listed = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'list --json').invocation)
    const rows = JSON.parse(listed.kind === 'success' ? listed.text ?? '{}' : '{}') as { turns: { turn: number }[] }
    expect(rows.turns.map(row => row.turn)).not.toContain(4)
  })

  it('keeps the current system prompt out of the rebuilt conversation', async () => {
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      { type: 'step/start', seq: 1, time: T0 + 1, data: { turn: 1, step: 1 } },
      { type: 'system/message', seq: 2, time: T0 + 2, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: { id: 'sys-1', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'current system' }] },
      } },
      userEvent(3, T0 + 3, 'first prompt'),
      { type: 'assistant/message', seq: 4, time: T0 + 4, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: 'first answer' }],
          source: { provider: 'test-provider', model: 'test-model' },
        }),
        stream: [],
      } },
      { type: 'step/end', seq: 5, time: T0 + 5, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 6, time: T0 + 6, data: { turn: 1 } },
      { type: 'turn/start', seq: 7, time: T0 + 7, data: { turn: 2 } },
      userEvent(8, T0 + 8, 'second prompt'),
      { type: 'turn/end', seq: 9, time: T0 + 9, data: { turn: 2 } },
      { type: 'turn/start', seq: 10, time: T0 + 10, data: { turn: 3 } },
      userEvent(11, T0 + 11, 'third prompt'),
      { type: 'turn/end', seq: 12, time: T0 + 12, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 3 --compact-before').invocation)).kind).toBe('success')
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 2 --conversation').invocation)).kind).toBe('success')
    const roles = session.deriveMessages().map(message => message.role)
    expect(roles).toEqual(['system', 'user', 'assistant'])
    const first = session.eventAt(session.surface.nodes[0]!)
    expect(first?.type).toBe('system/message')
    expect(JSON.stringify(first?.type === 'system/message' ? first.data.message.content : []))
      .toContain('current system')
    assertReloadable(session)
  })

  it('refuses a rebuild while the log still has an open turn', async () => {
    const events = [
      ...twoTurns(),
      { type: 'turn/start', seq: 6, time: T0 + 6, data: { turn: 3 } },
      userEvent(7, T0 + 7, 'third prompt'),
    ]
    const session = makeSession(events)
    const before = session.seq
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 2 --conversation').invocation)
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/open turn/)
    expect(session.seq).toBe(before)
  })

  it('reports compaction as unavailable without an LLM or token meter', async () => {
    const session = makeSession()
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'apply 2 --compact-before').invocation)
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/unavailable/)
  })

  it('reports nothing to undo when no rewind was recorded', async () => {
    const session = makeSession()
    const result = await runRewindCommand(makeDeps(session.snapshotEvents()), makeInvocation(session, 'undo').invocation)
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/Nothing to undo/)
  })

  it('undoes a conversation rewind and restores the reloadable prefix', async () => {
    const session = makeSession()
    const before = session.deriveMessages().map(message => JSON.stringify(message.content))
    const first = makeDeps(session.snapshotEvents())
    const rewound = await runRewindCommand(first, makeInvocation(session, 'apply 2 --conversation --json').invocation)
    expect(rewound.kind).toBe('success')
    expect(first.savedUndo).toHaveLength(1)
    const record = first.savedUndo[0]!
    expect(record.files).toBeUndefined()
    expect(record.conversation).toBeDefined()
    const deps = makeDeps(session.snapshotEvents(), { undo: record })
    const undone = await runRewindCommand(deps, makeInvocation(session, 'undo --json').invocation)
    expect(undone.kind).toBe('success')
    const payload = JSON.parse(undone.kind === 'success' ? undone.text ?? '{}' : '{}') as {
      undo: boolean
      conversation: { replayed: number }
    }
    expect(payload.undo).toBe(true)
    expect(payload.conversation.replayed).toBe(1)
    expect(deps.undoState.cleared).toBe(1)
    expect(session.deriveMessages().map(message => JSON.stringify(message.content))).toEqual(before)
    const head = session.snapshotEvents().find(event => event.type === 'developer/message'
      && (event.data as { message: { source?: { kind?: string } } }).message.source?.kind === 'rewind-undo')
    expect(head).toBeDefined()
    assertReloadable(session)
  })

  it('does not change anything in an undo dry run', async () => {
    const session = makeSession()
    const first = makeDeps(session.snapshotEvents())
    expect((await runRewindCommand(first, makeInvocation(session, 'apply 2 --conversation').invocation)).kind).toBe('success')
    const record = first.savedUndo[0]!
    const before = session.seq
    const deps = makeDeps(session.snapshotEvents(), { undo: record })
    const result = await runRewindCommand(deps, makeInvocation(session, 'undo --dry-run --json').invocation)
    expect(result.kind).toBe('success')
    const payload = JSON.parse(result.kind === 'success' ? result.text ?? '{}' : '{}') as { dryRun: boolean }
    expect(payload.dryRun).toBe(true)
    expect(session.seq).toBe(before)
    expect(deps.undoState.cleared).toBe(0)
  })

  it('refuses an undo after the conversation moved on', async () => {
    const session = makeSession()
    const first = makeDeps(session.snapshotEvents())
    expect((await runRewindCommand(first, makeInvocation(session, 'apply 2 --conversation').invocation)).kind).toBe('success')
    const record = first.savedUndo[0]!
    session.append([['user/message', createUserMessage({
      content: [{ type: 'text', text: 'later message' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' }]] as never)
    const before = session.seq
    const result = await runRewindCommand(
      makeDeps(session.snapshotEvents(), { undo: record }),
      makeInvocation(session, 'undo').invocation,
    )
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/changed after the last rewind/)
    expect(session.seq).toBe(before)
  })

  it('reports an available undo in the turn list', async () => {
    const session = makeSession()
    const first = makeDeps(session.snapshotEvents())
    expect((await runRewindCommand(first, makeInvocation(session, 'apply 2 --conversation').invocation)).kind).toBe('success')
    const record = first.savedUndo[0]!
    const listed = await runRewindCommand(
      makeDeps(session.snapshotEvents(), { undo: record }),
      makeInvocation(session, 'list --json --brief').invocation,
    )
    expect(listed.kind).toBe('success')
    const payload = JSON.parse(listed.kind === 'success' ? listed.text ?? '{}' : '{}') as {
      undo: { turn: number; files: boolean; conversation: boolean; available: boolean }
    }
    expect(payload.undo).toMatchObject({ turn: 2, files: false, conversation: true, available: true })
  })

  it('undoes a file rewind back to the pre-rewind work tree', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    const storageDir = await tempDir('dsh-rewind-store-')
    const git = new NodeGit()
    const workspace = await locateWorkspace(git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
    if (workspace === null) throw new Error('repo not located')
    const beforeTree = await snapshotTree(git, workspace, repo.signal)
    await rewriteFile(repo, 'a.txt', 'two\n')
    const session = makeSession(twoTurns(), { cwd: repo.root })
    const checkpoint: Checkpoint = {
      turn: 2,
      at: T0 + 3,
      cwd: repo.root,
      repoRoot: repo.root,
      workspaceKey: workspaceKey(repo.root),
      beforeTree,
      complete: true,
    }
    const first = makeDeps(session.snapshotEvents(), { checkpoint, git, workspaces: { forRoot: async () => workspace } })
    expect((await runRewindCommand(first, makeInvocation(session, 'apply 2 --files').invocation)).kind).toBe('success')
    expect(await readFile(join(repo.root, 'a.txt'), 'utf8')).toBe('one\n')
    const record = first.savedUndo[0]!
    expect(record.conversation).toBeUndefined()
    expect(record.files).toMatchObject({ repoRoot: repo.root, afterTree: beforeTree })
    const deps = makeDeps(session.snapshotEvents(), {
      checkpoint, undo: record, git, workspaces: { forRoot: async () => workspace },
    })
    const undone = await runRewindCommand(deps, makeInvocation(session, 'undo --json').invocation)
    expect(undone.kind).toBe('success')
    expect(await readFile(join(repo.root, 'a.txt'), 'utf8')).toBe('two\n')
    expect(deps.undoState.cleared).toBe(1)
  })

  it('refuses a file undo after the work tree changed', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    const storageDir = await tempDir('dsh-rewind-store-')
    const git = new NodeGit()
    const workspace = await locateWorkspace(git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
    if (workspace === null) throw new Error('repo not located')
    const beforeTree = await snapshotTree(git, workspace, repo.signal)
    await rewriteFile(repo, 'a.txt', 'two\n')
    const session = makeSession(twoTurns(), { cwd: repo.root })
    const checkpoint: Checkpoint = {
      turn: 2,
      at: T0 + 3,
      cwd: repo.root,
      repoRoot: repo.root,
      workspaceKey: workspaceKey(repo.root),
      beforeTree,
      complete: true,
    }
    const first = makeDeps(session.snapshotEvents(), { checkpoint, git, workspaces: { forRoot: async () => workspace } })
    expect((await runRewindCommand(first, makeInvocation(session, 'apply 2 --files').invocation)).kind).toBe('success')
    const record = first.savedUndo[0]!
    await writeFile(join(repo.root, 'a.txt'), 'three\n')
    const result = await runRewindCommand(
      makeDeps(session.snapshotEvents(), { checkpoint, undo: record, git, workspaces: { forRoot: async () => workspace } }),
      makeInvocation(session, 'undo').invocation,
    )
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' ? result.text : '').toMatch(/work tree changed/)
    expect(await readFile(join(repo.root, 'a.txt'), 'utf8')).toBe('three\n')
  })

  it('undoes a pre-compaction replay back to the compacted surface', async () => {
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'first prompt'),
      { type: 'turn/end', seq: 2, time: T0 + 2, data: { turn: 1 } },
      { type: 'turn/start', seq: 3, time: T0 + 3, data: { turn: 2 } },
      userEvent(4, T0 + 4, 'second prompt'),
      { type: 'turn/end', seq: 5, time: T0 + 5, data: { turn: 2 } },
      { type: 'turn/start', seq: 6, time: T0 + 6, data: { turn: 3 } },
      userEvent(7, T0 + 7, 'third prompt'),
      { type: 'turn/end', seq: 8, time: T0 + 8, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 3 --compact-before').invocation)).kind).toBe('success')
    const compacted = session.deriveMessages().map(message => JSON.stringify(message.content))
    const rewindDeps = deps()
    expect((await runRewindCommand(rewindDeps, makeInvocation(session, 'apply 2 --conversation').invocation)).kind).toBe('success')
    const record = rewindDeps.savedUndo[0]!
    expect(record.conversation?.shadowed.length).toBeGreaterThan(0)
    expect((await runRewindCommand(
      makeDeps(session.snapshotEvents(), { undo: record, llm: fakeLlm(), tokenMeter: fakeMeter() }),
      makeInvocation(session, 'undo').invocation,
    )).kind).toBe('success')
    expect(session.deriveMessages().map(message => JSON.stringify(message.content))).toEqual(compacted)
    assertReloadable(session)
  })

  it('undoes a cut-only rewind and restores the shadowed prompt', async () => {
    const session = makeSession()
    const first = makeDeps(session.snapshotEvents())
    const rewound = await runRewindCommand(first, makeInvocation(session, 'apply 1 --conversation').invocation)
    expect(rewound.kind).toBe('success')
    const record = first.savedUndo[0]!
    expect(record.conversation?.shadowed).toHaveLength(2)
    const undone = await runRewindCommand(
      makeDeps(session.snapshotEvents(), { undo: record }),
      makeInvocation(session, 'undo').invocation,
    )
    expect(undone.kind).toBe('success')
    expect(session.deriveMessages().map(message => message.role)).toEqual(['user', 'user'])
    const head = session.snapshotEvents().find(event => event.type === 'developer/message'
      && (event.data as { message: { source?: { kind?: string } } }).message.source?.kind === 'rewind-undo')
    expect(head).toBeDefined()
    assertReloadable(session)
  })

  it('undoes a compacted replay that carried tool calls', async () => {
    const callId = 'call-1' as never
    const events = [
      { type: 'turn/start', seq: 0, time: T0, data: { turn: 1 } },
      userEvent(1, T0 + 1, 'run a tool'),
      { type: 'step/start', seq: 2, time: T0 + 2, data: { turn: 1, step: 1 } },
      { type: 'assistant/message', seq: 3, time: T0 + 3, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createAssistantMessage({
          content: [{ type: 'tool-call', id: callId, name: 'demo', arguments: '{}' }],
          source: { provider: 'test-provider', model: 'test-model' },
        }),
        stream: [],
      } },
      { type: 'tool/call', seq: 4, time: T0 + 4, data: { turn: 1, step: 1, callId, name: 'demo', arguments: '{}' } },
      { type: 'tool/result', seq: 5, time: T0 + 5, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'tool ok' }], isError: false }),
      } },
      { type: 'assistant/message', seq: 6, time: T0 + 6, surfaceOp: 'append', data: {
        turn: 1, step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: 'finished' }],
          source: { provider: 'test-provider', model: 'test-model' },
        }),
        stream: [],
      } },
      { type: 'step/end', seq: 7, time: T0 + 7, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 8, time: T0 + 8, data: { turn: 1 } },
      { type: 'turn/start', seq: 9, time: T0 + 9, data: { turn: 2 } },
      userEvent(10, T0 + 10, 'second prompt'),
      { type: 'turn/end', seq: 11, time: T0 + 11, data: { turn: 2 } },
      { type: 'turn/start', seq: 12, time: T0 + 12, data: { turn: 3 } },
      userEvent(13, T0 + 13, 'third prompt'),
      { type: 'turn/end', seq: 14, time: T0 + 14, data: { turn: 3 } },
    ]
    const session = makeSession(events)
    const deps = () => makeDeps(session.snapshotEvents(), { llm: fakeLlm(), tokenMeter: fakeMeter() })
    expect((await runRewindCommand(deps(), makeInvocation(session, 'apply 3 --compact-before').invocation)).kind).toBe('success')
    const compacted = session.deriveMessages().map(message => JSON.stringify(message.content))
    const rewindDeps = deps()
    expect((await runRewindCommand(rewindDeps, makeInvocation(session, 'apply 2 --conversation').invocation)).kind).toBe('success')
    const record = rewindDeps.savedUndo[0]!
    expect((await runRewindCommand(
      makeDeps(session.snapshotEvents(), { undo: record, llm: fakeLlm(), tokenMeter: fakeMeter() }),
      makeInvocation(session, 'undo').invocation,
    )).kind).toBe('success')
    expect(session.deriveMessages().map(message => JSON.stringify(message.content))).toEqual(compacted)
    assertReloadable(session)
  })
})
