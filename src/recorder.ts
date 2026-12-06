/**
 * Record one Git working-tree checkpoint at the start of each top-level turn.
 * Every tool waits for the turn's baseline before it runs, so the snapshot is
 * taken before any tool can mutate the work tree.
 */
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { Git } from './git/runner.js'
import { snapshotTree } from './git/snapshot.js'
import type { WorkspaceResolver } from './git/workspace.js'
import { workspaceKey } from './paths.js'
import type { CheckpointStore } from './store.js'
import type { LoggerLike } from './types.js'

/** Tool execution facts the pre-execute listener can await on. */
export interface ToolExecutionLike {
  readonly agent?: { readonly session: Session } | undefined
}

/** One session's serialized snapshot queue. */
interface SessionState {
  turn: number
  chain: Promise<void>
  current: Promise<void> | undefined
  abort: AbortController
}

/** Everything the recorder needs from the plugin composition. */
export interface RecorderOptions {
  store: CheckpointStore
  workspaces: WorkspaceResolver
  git: () => Promise<Git | null>
  workingDirectory: { get(session: Session): string } | undefined
  logger: LoggerLike
  lifetime: AbortSignal
  /** Test seam: takes the baseline tree; defaults to the real Git snapshot. */
  snapshot?: (git: Git, workspace: Awaited<ReturnType<WorkspaceResolver['forCwd']>>, signal: AbortSignal) => Promise<string>
}

/** Whether a session is a top-level conversation the recorder snapshots. */
function isTopLevel(session: Session): boolean {
  return session.header.origin !== 'subagent' && (session.header.delegationDepth ?? 0) === 0
}

/** Incomplete checkpoint facts for a turn whose baseline could not be taken. */
function incomplete(turn: number, at: number, cwd: string, repoRoot: string, reason: string) {
  return {
    turn, at, cwd, repoRoot, workspaceKey: workspaceKey(repoRoot), beforeTree: '', complete: false, reason,
  }
}

/** Git checkpoint recorder for live sessions. */
export class SnapshotRecorder {
  private readonly states = new Map<string, SessionState>()
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly options: RecorderOptions) {}

  /** Observe one committed session event; `turn/start` queues a snapshot. */
  observe(session: Session, event: SessionEvent): void {
    // Only top-level sessions are retained for parent lookup, so subagent
    // sessions observed for their events do not pin the process.
    if (isTopLevel(session)) this.sessions.set(session.id, session)
    if (event.type === 'turn/start') this.startTurn(session, event.data.turn, event.time)
  }

  /** Wait for the pending baseline of the session behind one tool execution. */
  async settleFor(execution: ToolExecutionLike): Promise<void> {
    const session = execution.agent?.session
    if (session === undefined) return
    const state = this.stateBehind(session)
    await state?.current?.catch(() => {})
  }

  /** Abort and forget one disposed session. */
  forget(session: Session): void {
    const state = this.states.get(session.id)
    this.states.delete(session.id)
    this.sessions.delete(session.id)
    state?.abort.abort()
  }

  /** Abort every pending baseline and wait for settlement. */
  async dispose(): Promise<void> {
    const pending: Promise<void>[] = []
    for (const state of this.states.values()) {
      state.abort.abort()
      if (state.current !== undefined) pending.push(state.current.catch(() => {}))
    }
    this.states.clear()
    this.sessions.clear()
    await Promise.all(pending)
  }

  /** Find the tracked top-level state behind a session, walking subagent ancestry. */
  private stateBehind(session: Session): SessionState | undefined {
    let current: Session | undefined = session
    for (let depth = 0; depth < 8 && current !== undefined; depth += 1) {
      const state = this.states.get(current.id)
      if (state !== undefined) return state
      const parent: string | undefined = current.header.parentSession
      current = parent === undefined ? undefined : this.sessions.get(parent)
    }
    return undefined
  }

  /** Queue the baseline of one top-level turn. */
  private startTurn(session: Session, turn: number, at: number): void {
    if (!isTopLevel(session)) return
    const cwd = this.options.workingDirectory?.get(session) ?? session.header.cwd
    if (cwd === undefined || cwd === '') return
    let state = this.states.get(session.id)
    if (state === undefined) {
      state = { turn: -1, chain: Promise.resolve(), current: undefined, abort: new AbortController() }
      this.states.set(session.id, state)
    }
    if (turn <= state.turn) return
    state.turn = turn
    const signal = AbortSignal.any([state.abort.signal, this.options.lifetime])
    const task = state.chain.then(() => this.capture(session.id, turn, at, cwd, signal))
    state.current = task
    state.chain = task.catch(() => {})
  }

  /** Take and store one turn's baseline tree, recording an incomplete checkpoint on failure. */
  private async capture(
    sessionId: string,
    turn: number,
    at: number,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> {
    let repoRoot = cwd
    try {
      const git = await this.options.git()
      if (git === null) {
        await this.options.store.saveCheckpoint(sessionId, incomplete(turn, at, cwd, cwd, 'git is unavailable'))
        return
      }
      const workspace = await this.options.workspaces.forCwd(cwd, signal)
      if (workspace === null) {
        await this.options.store.saveCheckpoint(sessionId, incomplete(turn, at, cwd, cwd, 'not inside a git repository'))
        return
      }
      repoRoot = workspace.root
      const takeSnapshot = this.options.snapshot ?? snapshotTree
      const tree = await takeSnapshot(git, workspace, signal)
      if (signal.aborted) return
      await this.options.store.saveCheckpoint(sessionId, {
        turn,
        at,
        cwd,
        repoRoot: workspace.root,
        workspaceKey: workspaceKey(workspace.root),
        beforeTree: tree,
        complete: true,
      })
    } catch (error: unknown) {
      if (signal.aborted) return
      const reason = error instanceof Error ? error.message : String(error)
      this.options.logger.warn(`rewind: turn ${String(turn)} checkpoint was not recorded: ${reason}`)
      await this.options.store.saveCheckpoint(sessionId, incomplete(turn, at, cwd, repoRoot, reason)).catch(() => {})
    }
  }
}
