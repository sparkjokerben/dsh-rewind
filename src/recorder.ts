import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { Git } from './git/runner.js'
import { snapshotTree } from './git/snapshot.js'
import type { WorkspaceResolver } from './git/workspace.js'
import { workspaceKey } from './paths.js'
import type { CheckpointStore } from './store.js'
import type { LoggerLike } from './types.js'

export interface ToolExecutionLike {
  readonly agent?: { readonly session: Session } | undefined
}

interface SessionState {
  turn: number
  chain: Promise<void>
  current: Promise<void> | undefined
  abort: AbortController
}

export interface RecorderOptions {
  store: CheckpointStore
  workspaces: WorkspaceResolver
  git: () => Promise<Git | null>
  workingDirectory: { get(session: Session): string } | undefined
  logger: LoggerLike
  lifetime: AbortSignal
  snapshot?: (git: Git, workspace: Awaited<ReturnType<WorkspaceResolver['forCwd']>>, signal: AbortSignal) => Promise<string>
}

function isTopLevel(session: Session): boolean {
  return session.header.origin !== 'subagent' && (session.header.delegationDepth ?? 0) === 0
}

function incomplete(turn: number, at: number, cwd: string, repoRoot: string, reason: string) {
  return {
    turn, at, cwd, repoRoot, workspaceKey: workspaceKey(repoRoot), beforeTree: '', complete: false, reason,
  }
}

export class SnapshotRecorder {
  private readonly states = new Map<string, SessionState>()
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly options: RecorderOptions) {}

  observe(session: Session, event: SessionEvent): void {
    if (isTopLevel(session)) this.sessions.set(session.id, session)
    if (event.type === 'turn/start') this.startTurn(session, event.data.turn, event.time)
  }

  async settleFor(execution: ToolExecutionLike): Promise<void> {
    const session = execution.agent?.session
    if (session === undefined) return
    const state = this.stateBehind(session)
    await state?.current?.catch(() => {})
  }

  forget(session: Session): void {
    const state = this.states.get(session.id)
    this.states.delete(session.id)
    this.sessions.delete(session.id)
    state?.abort.abort()
  }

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
