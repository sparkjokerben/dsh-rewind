/**
 * `/rewind`: list checkpoints and apply a file, conversation, or compaction
 * change inside one idle maintenance task.
 */
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { CompactionAgentLike, LlmLike, TokenMeterLike } from './compaction.js'
import { compactPlan, compactedTurns, hiddenByCompaction, planCompaction } from './compaction.js'
import type { Config } from './config.js'
import type { Git } from './git/runner.js'
import { changedPaths, gitlinkPaths, removeWorktreePaths, restoreTreePaths, snapshotTree, type RestoreFailure } from './git/snapshot.js'
import type { GitWorkspace, WorkspaceResolver } from './git/workspace.js'
import type { CheckpointStore } from './store.js'
import { appendReplay, openTurn, planReplay, type ReplayPlan } from './replay.js'
import { computeSurfaceCut, hiddenByRewind } from './surface.js'
import { planUndo, surfaceHash, undoAvailability } from './undo.js'
import type {
  EventsObservation, FileCheckpointState, LoggerLike, TurnFacts, UndoConversation, UndoFiles, UndoRecord,
} from './types.js'
import { RewindError } from './types.js'

/** Prompt preview length used by the checkpoint list. */
const PROMPT_PREVIEW_LIMIT = 80
/** Path samples printed in one command result. */
const PATH_SAMPLE_LIMIT = 8

const USAGE = [
  'Usage:',
  '  /rewind list [--json] [--brief]',
  '  /rewind apply <turn> [--files] [--conversation] [--compact-before|--compact-after] [--dry-run] [--json]',
  '  /rewind undo [--dry-run] [--json]',
].join('\n')

/** One rewind intent the picker and grammar share. */
export type ApplyMode = 'both' | 'files' | 'conversation' | 'compact-before' | 'compact-after'

/** Host dependencies the command needs. */
export interface RewindCommandDeps {
  config: Config
  store: CheckpointStore
  workspaces: WorkspaceResolver
  git: () => Promise<Git | null>
  llm: () => LlmLike | undefined
  tokenMeter: () => TokenMeterLike | undefined
  observe(sessionId: string): Promise<EventsObservation>
  logger: LoggerLike
}

/** Parsed command line. */
type Parsed =
  | { kind: 'help' }
  | { kind: 'invalid'; message: string }
  | { kind: 'list'; json: boolean; brief: boolean }
  | { kind: 'apply'; turn: number; mode: ApplyMode; dryRun: boolean; json: boolean }
  | { kind: 'undo'; dryRun: boolean; json: boolean }

/** File half of one applied rewind. */
interface FileOutcome {
  restored: number
  deleted: number
  skipped: string[]
  paths: string[]
}

/** Conversation half of one applied rewind. */
interface ConversationOutcome {
  changed: boolean
  replaced: number
  /** Number of messages re-appended for a pre-compaction turn. */
  replayed?: number
}

/** One checkpoint-list row, shared by the text and JSON forms. */
interface ListRow {
  turn: number
  at: number
  prompt: string
  checkpoint: 'ready' | 'missing' | 'unavailable'
  files: FileCheckpointState
  hidden: boolean
  compacted: boolean
}

/** Whether one command failure is expected and safe to render. */
function errorResult(text: string): CommandResult {
  return { kind: 'error', text }
}

/** Collapse a message's text blocks into one bounded preview line. */
function preview(content: readonly ContentBlock[], limit: number): string {
  let text = ''
  for (const block of content) {
    if (block.type !== 'text') continue
    text += text === '' ? block.text : ` ${block.text}`
    if (text.length >= limit * 2) break
  }
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length > limit - 1 ? `${normalized.slice(0, limit - 1).trimEnd()}…` : normalized
}

/**
 * Fold turn boundaries, start times, and first human prompt previews.
 * @param events - complete session log.
 * @returns turns in ascending order.
 */
export function deriveTurns(events: readonly SessionEvent[]): TurnFacts[] {
  const turns: TurnFacts[] = []
  let current: TurnFacts | undefined
  /** Internal replay turn opened by this plugin; it is not a user-visible turn. */
  let internal: number | undefined
  for (const event of events) {
    if (event.type === 'turn/start') {
      if ((event.data as { rewindReplay?: unknown }).rewindReplay === true) {
        internal = event.data.turn
        current = undefined
        continue
      }
      internal = undefined
      current = { turn: event.data.turn, startSeq: event.seq, at: event.time, prompt: '', ended: false }
      turns.push(current)
      continue
    }
    if (event.type === 'turn/end') {
      if (internal === event.data.turn) {
        internal = undefined
        current = undefined
        continue
      }
      const fact = turns.find(entry => entry.turn === event.data.turn)
      if (fact !== undefined) fact.ended = true
      if (current?.turn === event.data.turn) current = undefined
      continue
    }
    if (event.type !== 'user/message') continue
    if (internal !== undefined) continue
    if (event.data.source.kind !== 'user') continue
    const target = current ?? turns.at(-1)
    if (target === undefined || target.prompt !== '') continue
    target.prompt = preview(event.data.content, PROMPT_PREVIEW_LIMIT)
  }
  return turns
}

/** Whether a session is a subagent conversation the command refuses to rewind. */
function isSubagent(session: Session): boolean {
  return session.header.origin === 'subagent' || (session.header.delegationDepth ?? 0) > 0
}

/** Parse the command's own grammar. */
function parse(rawInput: string): Parsed {
  const tokens = rawInput.trim().split(/\s+/).filter(token => token !== '')
  if (tokens.length === 0) return { kind: 'help' }
  const subcommand = tokens[0]
  if (subcommand === 'list') {
    const flags = new Set(tokens.slice(1))
    if ([...flags].some(flag => flag !== '--json' && flag !== '--brief')) return { kind: 'invalid', message: USAGE }
    return { kind: 'list', json: flags.has('--json'), brief: flags.has('--brief') }
  }
  if (subcommand === 'undo') {
    const flags = new Set(tokens.slice(1))
    if ([...flags].some(flag => flag !== '--dry-run' && flag !== '--json')) return { kind: 'invalid', message: USAGE }
    return { kind: 'undo', dryRun: flags.has('--dry-run'), json: flags.has('--json') }
  }
  if (subcommand === 'apply') {
    const turnToken = tokens[1]
    if (turnToken === undefined || !/^\d+$/.test(turnToken)) return { kind: 'invalid', message: USAGE }
    const turn = Number(turnToken)
    if (!Number.isSafeInteger(turn)) return { kind: 'invalid', message: USAGE }
    const flags = new Set(tokens.slice(2))
    const allowed = new Set(['--files', '--conversation', '--compact-before', '--compact-after', '--dry-run', '--json'])
    for (const flag of flags) if (!allowed.has(flag)) return { kind: 'invalid', message: USAGE }
    const compactBefore = flags.has('--compact-before')
    const compactAfter = flags.has('--compact-after')
    const files = flags.has('--files')
    const conversation = flags.has('--conversation')
    if ((compactBefore && compactAfter) || ((compactBefore || compactAfter) && (files || conversation))) {
      return { kind: 'invalid', message: USAGE }
    }
    const mode: ApplyMode = compactBefore ? 'compact-before'
      : compactAfter ? 'compact-after'
        : files && conversation ? 'both'
          : files ? 'files'
            : conversation ? 'conversation' : 'both'
    return { kind: 'apply', turn, mode, dryRun: flags.has('--dry-run'), json: flags.has('--json') }
  }
  return { kind: 'invalid', message: USAGE }
}

/** Bounded path sample for one human-readable result. */
function pathSample(paths: readonly string[]): string {
  if (paths.length === 0) return ''
  const sample = paths.slice(0, PATH_SAMPLE_LIMIT).join(', ')
  return paths.length > PATH_SAMPLE_LIMIT ? `${sample} (+${String(paths.length - PATH_SAMPLE_LIMIT)} more)` : sample
}

/** Human-readable failure list. */
function failureText(failures: readonly RestoreFailure[]): string {
  return failures.slice(0, PATH_SAMPLE_LIMIT).map(failure => `${failure.path}: ${failure.reason}`).join('; ')
}

/**
 * Compare the current work tree with every recorded checkpoint tree.
 * Turns without a usable checkpoint report why files cannot be restored.
 * @param deps - host dependencies.
 * @param sessionId - session whose index is read.
 * @param signal - cancellation for the Git calls.
 * @returns per-turn file state; unknown when it could not be measured.
 */
async function fileStates(
  deps: RewindCommandDeps,
  sessionId: string,
  signal: AbortSignal,
): Promise<Map<number, FileCheckpointState>> {
  const record = await deps.store.load(sessionId)
  const states = new Map<number, FileCheckpointState>()
  const groups = new Map<string, { turn: number; beforeTree: string }[]>()
  for (const checkpoint of record.checkpoints) {
    if (!checkpoint.complete) {
      states.set(checkpoint.turn, 'unavailable')
      continue
    }
    states.set(checkpoint.turn, 'unknown')
    const group = groups.get(checkpoint.repoRoot)
    if (group === undefined) groups.set(checkpoint.repoRoot, [{ turn: checkpoint.turn, beforeTree: checkpoint.beforeTree }])
    else group.push({ turn: checkpoint.turn, beforeTree: checkpoint.beforeTree })
  }
  if (groups.size === 0) return states
  const git = await deps.git()
  if (git === null) return states
  for (const [root, checkpoints] of groups) {
    try {
      const workspace = await deps.workspaces.forRoot(root, signal)
      if (workspace === null) continue
      const current = await snapshotTree(git, workspace, signal)
      for (const checkpoint of checkpoints) {
        states.set(checkpoint.turn, checkpoint.beforeTree === current ? 'none' : 'changed')
      }
    } catch {
      // Leave unknown: the picker keeps the file modes available and the
      // restore itself reports the concrete failure.
    }
  }
  return states
}

/** List rewindable turns, file-change state, and whether a turn is still visible. */
async function listCheckpoints(
  deps: RewindCommandDeps,
  invocation: CommandInvocation,
  json: boolean,
  brief: boolean,
): Promise<CommandResult> {
  const sessionId = invocation.agent.session.id
  const observation = await deps.observe(sessionId)
  try {
    const events = observation.events
    const turns = deriveTurns(events).filter(turn => turn.prompt !== '')
    const record = await deps.store.load(sessionId)
    const checkpoints = new Map(record.checkpoints.map(checkpoint => [checkpoint.turn, checkpoint]))
    let files = new Map<number, FileCheckpointState>()
    if (turns.length > 0) {
      try {
        files = await fileStates(deps, sessionId, invocation.signal)
      } catch (error: unknown) {
        deps.logger.warn(`rewind: could not inspect checkpoint file state: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const condensed = compactedTurns(events)
    const undo = undoAvailability(invocation.agent.session, events, record.undo)
    const rows: ListRow[] = turns.map((turn) => {
      const checkpoint = checkpoints.get(turn.turn)
      const state = checkpoint === undefined ? 'missing' : checkpoint.complete ? 'ready' : 'unavailable'
      return {
        turn: turn.turn,
        at: turn.at,
        prompt: turn.prompt,
        checkpoint: state,
        files: files.get(turn.turn) ?? (checkpoint === undefined ? 'missing' : 'unknown'),
        hidden: hiddenByRewind(events, turn.turn),
        compacted: condensed.has(turn.turn),
      }
    })
    if (json) {
      const turns = brief
        ? rows.map(row => ({ turn: row.turn, files: row.files, hidden: row.hidden, compacted: row.compacted }))
        : rows
      return { kind: 'success', text: JSON.stringify({ sessionId, turns, ...(undo === undefined ? {} : { undo }) }) }
    }
    if (rows.length === 0) return { kind: 'success', text: 'No rewindable turns yet.' }
    const lines = ['Rewind checkpoints:']
    for (const row of rows) {
      const markers = `${row.hidden ? ' [hidden]' : ''}${row.compacted ? ' [compacted]' : ''}`
      const changes = row.files === 'changed' ? ', changes' : row.files === 'none' ? ', clean' : ''
      lines.push(`  turn ${String(row.turn)}  ${new Date(row.at).toISOString()}  "${row.prompt}"  [files: ${row.checkpoint}${changes}]${markers}`)
    }
    lines.push('Use /rewind apply <turn> [--files] [--conversation] [--compact-before|--compact-after] to rewind.')
    if (undo?.available) {
      const halves = [undo.files ? 'files' : '', undo.conversation ? 'conversation' : ''].filter(part => part !== '')
      lines.push(`Undo available: last rewind to before turn ${String(undo.turn)} (${halves.join(', ')}). Use /rewind undo.`)
    }
    return { kind: 'success', text: lines.join('\n') }
  } finally {
    observation.dispose()
  }
}

/** One prepared work-tree restore: everything needed before writing. */
interface TreeRestorePlan {
  git: Git
  workspace: GitWorkspace
  /** Tree whose entries are written back. */
  tree: string
  /** Work-tree snapshot taken now. */
  currentTree: string
  write: string[]
  remove: string[]
  skipped: string[]
}

/** Outcome of the file half plus the trees an undo record needs. */
interface FileRestoreResult {
  outcome: FileOutcome
  repoRoot: string
  /** Work tree before the restore, present when anything was changed. */
  currentTree?: string
  /** Work tree the restore left behind, present when anything was changed. */
  afterTree?: string
}

/** Snapshot the current tree, diff it against the target, and prepare the writes. */
async function prepareTreeRestore(
  deps: RewindCommandDeps,
  repoRoot: string,
  tree: string,
  expectedTree: string | undefined,
  signal: AbortSignal,
): Promise<TreeRestorePlan> {
  const git = await deps.git()
  if (git === null) throw new RewindError('no-git', 'File rewind requires a usable git on the Host.')
  const workspace = await deps.workspaces.forRoot(repoRoot, signal)
  if (workspace === null) {
    throw new RewindError('no-repository', `The recorded repository (${repoRoot}) is no longer available.`)
  }
  let currentTree: string
  let changes: Awaited<ReturnType<typeof changedPaths>>
  try {
    currentTree = await snapshotTree(git, workspace, signal)
    if (expectedTree !== undefined && currentTree !== expectedTree) {
      throw new RewindError('undo-stale',
        'The work tree changed after the last rewind; undo would discard those changes.')
    }
    changes = await changedPaths(git, workspace, tree, currentTree, signal)
  } catch (error: unknown) {
    if (error instanceof RewindError) throw error
    throw new RewindError('restore-failed', `Could not read the current work tree: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (changes.length === 0) return { git, workspace, tree, currentTree, write: [], remove: [], skipped: [] }
  if (changes.length > deps.config.maxPathsPerRestore) {
    throw new RewindError('too-many-paths',
      `${String(changes.length)} paths differ from the restore target, above the limit of ${String(deps.config.maxPathsPerRestore)}. `
      + 'Rewind the conversation only, or raise maxPathsPerRestore.')
  }
  let links: { before: Set<string>; current: Set<string> }
  try {
    links = {
      before: await gitlinkPaths(git, workspace, tree, deps.config.outputMaxBytes, signal),
      current: await gitlinkPaths(git, workspace, currentTree, deps.config.outputMaxBytes, signal),
    }
  } catch (error: unknown) {
    throw new RewindError('restore-failed', `Could not inspect the restore trees: ${error instanceof Error ? error.message : String(error)}`)
  }
  const skipped: string[] = []
  const write: string[] = []
  const remove: string[] = []
  for (const change of changes) {
    if (links.before.has(change.path) || links.current.has(change.path)) {
      skipped.push(change.path)
      continue
    }
    if (change.status === 'A') remove.push(change.path)
    else write.push(change.path)
  }
  return { git, workspace, tree, currentTree, write, remove, skipped }
}

/** Write or delete the prepared paths, unless this is a dry run. */
async function applyTreeRestore(plan: TreeRestorePlan, dryRun: boolean, signal: AbortSignal): Promise<FileOutcome> {
  if (!dryRun && (plan.write.length > 0 || plan.remove.length > 0)) {
    let failures: RestoreFailure[]
    try {
      failures = [
        ...await restoreTreePaths(plan.git, plan.workspace, plan.tree, plan.write, signal),
        ...await removeWorktreePaths(plan.workspace.root, plan.remove),
      ]
    } catch (error: unknown) {
      throw new RewindError('restore-failed', `File restore failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (failures.length > 0) {
      const applied = plan.write.length + plan.remove.length - failures.length
      throw new RewindError('restore-failed',
        `${String(failures.length)} path(s) could not be restored (${failureText(failures)}); `
        + `${String(applied)} path(s) may already have changed. The conversation was not changed; retry after resolving them.`)
    }
  }
  return {
    restored: plan.write.length,
    deleted: plan.remove.length,
    skipped: plan.skipped,
    paths: [...plan.write, ...plan.remove],
  }
}

/** Take the current tree, diff it against the checkpoint, and apply the file half. */
async function applyFiles(
  deps: RewindCommandDeps,
  sessionId: string,
  turn: number,
  dryRun: boolean,
  signal: AbortSignal,
): Promise<FileRestoreResult> {
  const checkpoint = await deps.store.checkpoint(sessionId, turn)
  if (checkpoint === undefined) {
    throw new RewindError('no-checkpoint', `No file checkpoint was recorded for turn ${String(turn)}.`)
  }
  if (!checkpoint.complete) {
    const reason = checkpoint.reason === undefined ? '' : `: ${checkpoint.reason}`
    throw new RewindError('no-checkpoint', `The file checkpoint for turn ${String(turn)} is unavailable${reason}.`)
  }
  const plan = await prepareTreeRestore(deps, checkpoint.repoRoot, checkpoint.beforeTree, undefined, signal)
  const outcome = await applyTreeRestore(plan, dryRun, signal)
  const changed = outcome.restored + outcome.deleted > 0
  if (!changed) return { outcome, repoRoot: checkpoint.repoRoot }
  // Skipped gitlink paths were not written, so the checkpoint tree may not
  // describe the work tree the restore left behind; snapshot it again.
  let afterTree = checkpoint.beforeTree
  if (!dryRun && plan.skipped.length > 0) {
    try {
      afterTree = await snapshotTree(plan.git, plan.workspace, signal)
    } catch (error: unknown) {
      deps.logger.warn(`rewind: could not snapshot the restored work tree: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { outcome, repoRoot: checkpoint.repoRoot, currentTree: plan.currentTree, afterTree }
}

/** Estimate the shadowed span's heuristic token price, when a meter is mounted. */
function spanTokens(meter: TokenMeterLike | undefined, session: Session, shadowed: readonly number[]): number | undefined {
  if (meter === undefined) return undefined
  try {
    const nodes = new Map(meter.measure(session).nodes.map(node => [node.seq as number, node.heuristicTokens]))
    return shadowed.reduce((total, seq) => total + (nodes.get(seq) ?? 0), 0)
  } catch {
    return undefined
  }
}

/** One compaction preview. */
interface CompactionPreview {
  direction: 'before' | 'after'
  items: number
  tokens: number | undefined
}

/** Run one compaction mode after the shared guards. */
async function applyCompaction(
  deps: RewindCommandDeps,
  invocation: CommandInvocation,
  parsed: Extract<Parsed, { kind: 'apply' }>,
  events: readonly SessionEvent[],
  signal: AbortSignal,
): Promise<CommandResult> {
  const session = invocation.agent.session
  const direction = parsed.mode === 'compact-before' ? 'before' : 'after'
  if (deriveTurns(events).some(turn => !turn.ended)) {
    throw new RewindError('busy', 'A turn has not finished yet. Stop it before compacting.')
  }
  const plan = planCompaction(session, events, parsed.turn, direction)
  if (plan === null) {
    throw new RewindError('no-range', direction === 'before'
      ? `There is no earlier conversation to compact before turn ${String(parsed.turn)}.`
      : `There is no conversation to compact from turn ${String(parsed.turn)} onward.`)
  }
  const meter = deps.tokenMeter()
  const preview: CompactionPreview = {
    direction,
    items: plan.shadowed.length,
    tokens: spanTokens(meter, session, plan.shadowed),
  }
  if (parsed.dryRun) return compactionResult(parsed, preview)
  const llm = deps.llm()
  if (llm === undefined || meter === undefined) {
    throw new RewindError('compaction-unavailable',
      'Context compaction is unavailable because this profile mounts no LLM or token-meter service.')
  }
  const agent: CompactionAgentLike = {
    session,
    options: (invocation.agent as { options?: { provider?: string; model?: string } }).options,
  }
  const outcome = await compactPlan({ llm, meter }, session, events, plan, agent, signal)
  return compactionResult(parsed, {
    direction,
    items: outcome.shadowedItemCount,
    tokens: outcome.shadowedTokenCount,
    summaryTokens: outcome.summaryTokenCount,
  })
}

/** Build the human or JSON result of one compaction. */
function compactionResult(
  parsed: Extract<Parsed, { kind: 'apply' }>,
  preview: CompactionPreview & { summaryTokens?: number },
): CommandResult {
  const where = preview.direction === 'before'
    ? `before turn ${String(parsed.turn)}`
    : `from turn ${String(parsed.turn)} onward`
  if (parsed.json) {
    return {
      kind: 'success',
      text: JSON.stringify({
        turn: parsed.turn,
        dryRun: parsed.dryRun,
        compact: {
          direction: preview.direction,
          items: preview.items,
          tokens: preview.tokens,
          ...preview.summaryTokens === undefined ? {} : { summaryTokens: preview.summaryTokens },
        },
      }),
    }
  }
  const tokens = preview.tokens === undefined ? '' : ` (~${String(preview.tokens)} tokens)`
  return {
    kind: 'success',
    text: parsed.dryRun
      ? `Dry run for turn ${String(parsed.turn)}: would compact ${String(preview.items)} item(s)${tokens} ${where}.`
      : `Compacted ${String(preview.items)} item(s)${tokens} ${where}.`,
  }
}

/** Extract the text of one user message, or undefined when it has no text. */
function userText(event: SessionEvent): string | undefined {
  if (event.type !== 'user/message') return undefined
  const message = event.data as {
    source?: { kind?: unknown }
    content?: readonly { type?: unknown; text?: unknown }[]
  }
  const text = (message.content ?? [])
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('\n')
    .trim()
  return text === '' ? undefined : text
}

/**
 * The user's original prompt for one turn, used to repopulate the composer
 * after a conversation rewind. Markers, compaction summaries, and agent
 * instructions are not prompts.
 * @param events - complete session log.
 * @param turn - host-assigned target turn.
 * @returns the prompt text, or undefined when the turn has none.
 */
export function targetPrompt(events: readonly SessionEvent[], turn: number): string | undefined {
  const start = events.find(event => event.type === 'turn/start' && event.data.turn === turn)
  if (start === undefined) return undefined
  const end = events.find(event => event.type === 'turn/end' && event.data.turn === turn)
  let fallback: string | undefined
  for (const event of events) {
    if (event.seq < start.seq) continue
    if (end !== undefined && event.seq > end.seq) break
    const text = userText(event)
    if (text === undefined) continue
    const kind = (event.data as { source?: { kind?: unknown } }).source?.kind
    if (kind === 'user' || kind === 'user-question-reply') return text
    if (fallback === undefined && kind !== 'compact-checkpoint' && kind !== 'rewind-checkpoint'
      && kind !== 'agent-instructions') fallback = text
  }
  return fallback
}

/** Build the human or JSON success result of a file/conversation rewind. */
function successResult(
  parsed: Extract<Parsed, { kind: 'apply' }>,
  files: FileOutcome | undefined,
  conversation: ConversationOutcome,
  prompt?: string,
): CommandResult {
  if (parsed.json) {
    return {
      kind: 'success',
      text: JSON.stringify({
        turn: parsed.turn,
        dryRun: parsed.dryRun,
        ...files === undefined ? {} : {
          files: { restored: files.restored, deleted: files.deleted, skipped: files.skipped, paths: files.paths },
        },
        conversation: {
          changed: conversation.changed,
          replaced: conversation.replaced,
          ...conversation.replayed === undefined ? {} : { replayed: conversation.replayed },
        },
        ...prompt === undefined ? {} : { prompt },
      }),
    }
  }
  const parts: string[] = []
  if (files !== undefined) {
    const fileParts = [`${String(files.restored)} file(s) restored`]
    if (files.deleted > 0) fileParts.push(`${String(files.deleted)} removed`)
    if (files.skipped.length > 0) fileParts.push(`${String(files.skipped.length)} skipped`)
    parts.push(fileParts.join(', '))
    if (files.paths.length > 0) parts.push(`Files: ${pathSample(files.paths)}`)
  }
  if (conversation.replayed !== undefined) {
    parts.push(parsed.dryRun
      ? `would replay ${String(conversation.replayed)} messages in place`
      : `conversation context replayed (${String(conversation.replayed)} messages)`)
  } else if (conversation.changed) parts.push(`conversation context truncated (${String(conversation.replaced)} nodes)`)
  else if (parsed.mode === 'both' || parsed.mode === 'conversation') parts.push('conversation already ends before that point')
  const prefix = parsed.dryRun ? `Dry run for turn ${String(parsed.turn)}` : `Rewound to before turn ${String(parsed.turn)}`
  return { kind: 'success', text: parts.length === 0 ? `${prefix}: nothing to change.` : `${prefix}: ${parts.join('; ')}.` }
}

/** The loop phase fields this plugin keeps in sync after a raw append. */
interface AgentTurnPhase {
  lastTurn?: unknown
  turn?: unknown
}

/**
 * Move the live agent's turn cursor past a synthetic replay envelope.
 * The loop computes its next turn from this cursor rather than from the raw
 * log, so an unsynced envelope leaves the next real turn with the same number
 * and makes the stored log fail its reload check.
 * @param agent - live agent that owns the session.
 * @param turn - synthetic turn just appended.
 */
function advanceReplayTurn(agent: CommandInvocation['agent'], turn: number): void {
  const phase = (agent as unknown as { phase?: AgentTurnPhase }).phase
  if (phase === undefined) return
  if (typeof phase.lastTurn === 'number') phase.lastTurn = Math.max(phase.lastTurn, turn)
  if (typeof phase.turn === 'number') phase.turn = Math.max(phase.turn, turn)
}

/** Apply one mode inside the already-owned maintenance phase. */
async function applyLocked(
  deps: RewindCommandDeps,
  invocation: CommandInvocation,
  parsed: Extract<Parsed, { kind: 'apply' }>,
  signal: AbortSignal,
): Promise<CommandResult> {
  const session = invocation.agent.session
  const sessionId = session.id
  const observation = await deps.observe(sessionId)
  try {
    const events = observation.events
    const facts = deriveTurns(events).find(turn => turn.turn === parsed.turn)
    if (facts === undefined) throw new RewindError('no-turn', `Turn ${String(parsed.turn)} does not exist in this conversation.`)
    if (!facts.ended) throw new RewindError('busy', `Turn ${String(parsed.turn)} has not finished yet. Stop it before rewinding.`)
    const compaction = parsed.mode === 'compact-before' || parsed.mode === 'compact-after'
    const conversation = parsed.mode === 'both' || parsed.mode === 'conversation'
    const compacted = hiddenByCompaction(events, parsed.turn)
    if (compaction || conversation) {
      if (hiddenByRewind(events, parsed.turn)) {
        throw new RewindError('already-rewound',
          `Turn ${String(parsed.turn)} was already hidden by an earlier rewind. Choose a later turn; --files still works on a hidden turn.`)
      }
      if (compaction && compacted) {
        throw new RewindError('compacted',
          `Turn ${String(parsed.turn)} was already condensed by an earlier compaction. Choose a later turn; --files still works on a condensed turn.`)
      }
    }
    if (compaction) return await applyCompaction(deps, invocation, parsed, events, signal)
    // Validate the cut and rebuild the model prefix in this session. The
    // rebuild also drops old rewind markers; a plain cut is used when the
    // prefix is already clean.
    const replay: ReplayPlan | null = conversation
      ? planReplay(session, session.snapshotEvents(), parsed.turn, facts.startSeq)
      : null
    if (conversation) computeSurfaceCut(session, events, parsed.turn)
    let fileRestore: FileRestoreResult | undefined
    if (parsed.mode === 'both' || parsed.mode === 'files') {
      fileRestore = await applyFiles(deps, sessionId, parsed.turn, parsed.dryRun, signal)
    }
    const files = fileRestore?.outcome
    let outcome: ConversationOutcome = { changed: false, replaced: 0 }
    let conversationUndo: UndoConversation | undefined
    if (replay !== null) {
      const noop = replay.pivot === null && replay.copies.length === 0 && replay.shadowed.length === 0
      if (!parsed.dryRun && !noop) {
        try {
          const appended = appendReplay(session, replay, facts.at)
          if (appended.turn !== undefined) advanceReplayTurn(invocation.agent, appended.turn)
          conversationUndo = {
            shadowed: replay.shadowed.map(seq => Number(seq)),
            head: Number(appended.head),
            surfaceHash: surfaceHash(session.surface.nodes),
          }
        } catch (error: unknown) {
          const reason = error instanceof Error ? error.message : String(error)
          throw new RewindError('conversation-unavailable',
            `The conversation could not be replayed after the file restore: ${reason}`)
        }
      }
      const rebuilt = (replay.pivot === null ? 0 : 1) + replay.copies.length
      outcome = noop
        ? { changed: false, replaced: 0 }
        : { changed: true, replaced: replay.shadowed.length, ...(rebuilt > 0 ? { replayed: rebuilt } : {}) }
    }
    if (!parsed.dryRun) {
      const undoFiles: UndoFiles | undefined = fileRestore === undefined
        || fileRestore.currentTree === undefined || fileRestore.afterTree === undefined
        ? undefined
        : { repoRoot: fileRestore.repoRoot, tree: fileRestore.currentTree, afterTree: fileRestore.afterTree }
      if (undoFiles !== undefined || conversationUndo !== undefined) {
        const undo: UndoRecord = {
          turn: parsed.turn,
          at: Date.now(),
          ...(undoFiles === undefined ? {} : { files: undoFiles }),
          ...(conversationUndo === undefined ? {} : { conversation: conversationUndo }),
        }
        try {
          await deps.store.saveUndo(sessionId, undo)
        } catch (error: unknown) {
          deps.logger.warn(`rewind: could not save the undo record: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    return successResult(parsed, files, outcome,
      conversation ? targetPrompt(events, parsed.turn) : undefined)
  } finally {
    observation.dispose()
  }
}

/** Build the human or JSON result of one undo. */
function undoResult(
  parsed: Extract<Parsed, { kind: 'undo' }>,
  record: UndoRecord,
  files: FileOutcome | undefined,
  conversation: { replayed: number; replaced: number } | undefined,
): CommandResult {
  if (parsed.json) {
    return {
      kind: 'success',
      text: JSON.stringify({
        undo: true,
        turn: record.turn,
        dryRun: parsed.dryRun,
        ...(files === undefined ? {} : {
          files: { restored: files.restored, deleted: files.deleted, skipped: files.skipped, paths: files.paths },
        }),
        ...(conversation === undefined ? {} : { conversation }),
      }),
    }
  }
  const parts: string[] = []
  if (files !== undefined) {
    const fileParts = [`${String(files.restored)} file(s) restored`]
    if (files.deleted > 0) fileParts.push(`${String(files.deleted)} removed`)
    if (files.skipped.length > 0) fileParts.push(`${String(files.skipped.length)} skipped`)
    parts.push(fileParts.join(', '))
    if (files.paths.length > 0) parts.push(`Files: ${pathSample(files.paths)}`)
  }
  if (conversation !== undefined) {
    parts.push(`${parsed.dryRun ? 'would restore' : 'restored'} ${String(conversation.replayed)} conversation message(s)`)
  }
  const prefix = parsed.dryRun
    ? `Dry run for undoing the rewind to turn ${String(record.turn)}`
    : `Undid the rewind to turn ${String(record.turn)}`
  return { kind: 'success', text: parts.length === 0 ? `${prefix}: nothing to change.` : `${prefix}: ${parts.join('; ')}.` }
}

/** Undo the last applied rewind inside the already-owned maintenance phase. */
async function applyUndo(
  deps: RewindCommandDeps,
  invocation: CommandInvocation,
  parsed: Extract<Parsed, { kind: 'undo' }>,
  signal: AbortSignal,
): Promise<CommandResult> {
  const session = invocation.agent.session
  const sessionId = session.id
  const observation = await deps.observe(sessionId)
  try {
    const events = observation.events
    const record = await deps.store.loadUndo(sessionId)
    if (record === undefined) {
      throw new RewindError('no-undo', 'Nothing to undo: no rewind was applied in this session.')
    }
    if (openTurn(events) !== undefined) {
      throw new RewindError('busy', 'The conversation still has an open turn; wait for it to settle before undoing.')
    }
    const replay = record.conversation === undefined ? null : planUndo(session, events, record)
    const restore = record.files === undefined
      ? undefined
      : await prepareTreeRestore(deps, record.files.repoRoot, record.files.tree, record.files.afterTree, signal)
    let files: FileOutcome | undefined = restore === undefined ? undefined : {
      restored: restore.write.length,
      deleted: restore.remove.length,
      skipped: restore.skipped,
      paths: [...restore.write, ...restore.remove],
    }
    const conversation = replay === null ? undefined : {
      replayed: replay.copies.length,
      replaced: replay.shadowed.length,
    }
    if (parsed.dryRun) return undoResult(parsed, record, files, conversation)
    if (restore !== undefined) files = await applyTreeRestore(restore, false, signal)
    if (replay !== null) {
      try {
        const appended = appendReplay(session, replay, record.at, 'rewind-undo')
        if (appended.turn !== undefined) advanceReplayTurn(invocation.agent, appended.turn)
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new RewindError('conversation-unavailable', `The rewind could not be undone: ${reason}`)
      }
    }
    try {
      await deps.store.clearUndo(sessionId)
    } catch (error: unknown) {
      deps.logger.warn(`rewind: could not clear the undo record: ${error instanceof Error ? error.message : String(error)}`)
    }
    return undoResult(parsed, record, files, conversation)
  } finally {
    observation.dispose()
  }
}

/**
 * Execute one `/rewind` invocation. Expected failures settle as error results;
 * an occupied agent is refused without cancelling the running turn.
 * @param deps - host dependencies.
 * @param invocation - command invocation from the registry.
 * @returns settled human or machine-readable result.
 */
export async function runRewindCommand(deps: RewindCommandDeps, invocation: CommandInvocation): Promise<CommandResult> {
  const parsed = parse(invocation.rawInput)
  if (parsed.kind === 'help') return { kind: 'success', text: USAGE }
  if (parsed.kind === 'invalid') return errorResult(parsed.message)
  if (!deps.config.enabled) return errorResult('Rewind is disabled in this profile.')
  if (isSubagent(invocation.agent.session)) return errorResult('Rewind is only available in a top-level conversation.')
  if (parsed.kind === 'list') return listCheckpoints(deps, invocation, parsed.json, parsed.brief)
  if (invocation.agent.status === 'running') {
    return errorResult('Rewind is unavailable while this turn is running. Stop it and try again; background jobs are not affected.')
  }
  try {
    return await invocation.agent.runMaintenance(maintenanceSignal => {
      const signal = AbortSignal.any([maintenanceSignal, invocation.signal])
      return parsed.kind === 'undo'
        ? applyUndo(deps, invocation, parsed, signal)
        : applyLocked(deps, invocation, parsed, signal)
    })
  } catch (error: unknown) {
    if (error instanceof RewindError) return errorResult(error.message)
    return errorResult(`Rewind failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
