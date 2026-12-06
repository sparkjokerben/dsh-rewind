/**
 * Idle-range context compaction: summarize one turn-bounded surface span with
 * the agent's routed model and land it as a standard DSH compaction checkpoint
 * inside a standalone `turn: null` bracket. The compaction backend's
 * `compactRegion` only runs inside an open turn, so a human command between
 * turns performs the same transaction here.
 */
import { randomUUID } from 'node:crypto'
import type { CompactionId } from '@deepseek-ai/dsh-compaction'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type {
  ContentBlock, FinishReason, GenerateOptions, RequestMessage, StreamChunk, TokenUsage,
} from '@deepseek-ai/dsh-llm/types'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import type { CommandId } from '@deepseek-ai/dsh-commands/brand'
import { compactionOpen } from './surface.js'
import { RewindError } from './types.js'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    /** One compaction checkpoint summary. */
    compaction: true
  }
}

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    /** The replacement user message a compaction wrote. */
    'compact-checkpoint': {
      kind: 'compact-checkpoint'
      compactionId: CompactionId
      sourceCommandId?: CommandId
    }
  }
}

/** Which side of the selected turn the summary replaces. */
export type CompactionDirection = 'before' | 'after'

/** Max output tokens requested from the summarization call. */
const SUMMARY_MAX_TOKENS = 8192

/** Tags wrapping the structured summary inside the landed checkpoint node. */
const SUMMARY_OPEN_TAG = '<compacted-summary>'
const SUMMARY_CLOSE_TAG = '</compacted-summary>'

/** Instruction appended after the replayed conversation, matching the DSH backend. */
const COMPACTION_INSTRUCTION = [
  'You are now acting as a compaction engine for this AI coding assistant. Condense the conversation ABOVE into a structured checkpoint that lets another model resume the work with no loss of essential context.',
  '',
  'Output EXACTLY the Markdown structure below: keep every section, in order. Use terse bullets, not prose paragraphs. Write "(none)" for an empty section — never drop a section.',
  '',
  '## Primary Request and Intent',
  "- [the user's original and evolving goals; quote verbatim where the exact wording matters]",
  '',
  '## Key Technical Concepts',
  '- [technologies, frameworks, patterns, and conventions in play]',
  '',
  '## Files and Code',
  '- [exact path: why it matters, key changes or snippets]',
  '',
  '## Errors and Fixes',
  '- [error: how it was resolved, plus any related user feedback]',
  '',
  '## Pending Jobs',
  '- [explicitly requested work not yet completed]',
  '',
  '## Current Work',
  '- [precisely what was in progress at this checkpoint]',
  '',
  '## Next Step',
  '- [the single next action, directly in line with the most recent request, or "(none)"]',
  '',
  '## Critical Context',
  '- [decisions and their rationale, constraints, user preferences, open questions, data needed to continue]',
  '',
  'Rules:',
  '- Write concise English engineering prose. Preserve exact file paths, commands, error strings, identifiers, numeric values, function signatures, and syntax fragments.',
  '- Capture user feedback and explicit instructions faithfully, especially corrections.',
  '- Do NOT mention this summarization request or that the context was compacted.',
  '- Output only the checkpoint text: do not call any tool or take any other action.',
  `- If the conversation already contains a ${SUMMARY_OPEN_TAG} block, it is a PRIOR checkpoint. Do not copy it forward verbatim: preserve still-true facts, drop stale ones, and merge newer information into a single consolidated summary under the same structure.`,
].join('\n')

/** Framing that makes the replacement user message established context. */
const CHECKPOINT_PREAMBLE =
  'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.'

/** Minimal LLM seam the summarizer needs. */
export interface LlmLike {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** Minimal token-meter seam used for the compaction shadow price. */
export interface TokenMeterLike {
  measure(session: Session): {
    readonly nodes: readonly { readonly seq: SessionSeq; readonly tokens: number; readonly heuristicTokens: number }[]
  }
  estimateMessage(message: { readonly content: readonly ContentBlock[] }): number
}

/** Agent fields the summarizer reads without depending on the agent package. */
export interface CompactionAgentLike {
  readonly session: Session
  readonly options?: { readonly provider?: string; readonly model?: string }
}

/** One validated span of current surface positions to replace. */
export interface CompactionPlan {
  /** Target turn the user selected. */
  readonly turn: number
  /** Which side of the turn is shadowed. */
  readonly direction: CompactionDirection
  /** First shadowed surface node, inclusive. */
  readonly start: SessionSeq
  /** Last shadowed surface node, inclusive. */
  readonly end: SessionSeq
  /** Every shadowed surface node, in surface order. */
  readonly shadowed: readonly SessionSeq[]
}

/** Facts one committed compaction returns to the command. */
export interface CompactionOutcome {
  readonly compactionId: string
  readonly summarySeq: SessionSeq
  readonly shadowedItemCount: number
  readonly shadowedTokenCount: number
  readonly summaryTokenCount: number
}

/** Surface operations and shadowed nodes recorded by earlier compactions. */
interface CompactionState {
  readonly shadowed: ReadonlySet<number>
  readonly ranges: readonly { readonly start: number; readonly end: number }[]
}

/** First log position one surface node covers. */
function coverStart(event: SessionEvent): number {
  const op = (event as { surfaceOp?: unknown }).surfaceOp
  if (typeof op === 'object' && op !== null && (op as { op?: unknown }).op === 'replace') {
    return Number((op as { startSeq: number }).startSeq)
  }
  return event.seq as number
}

/** Whether one surface node is a replacement covering a log position. */
function covers(event: SessionEvent, seq: number): boolean {
  const op = (event as { surfaceOp?: unknown }).surfaceOp
  if (typeof op !== 'object' || op === null || (op as { op?: unknown }).op !== 'replace') return false
  const range = op as { startSeq: number; endSeq: number }
  return Number(range.startSeq) <= seq && seq <= Number(range.endSeq)
}

/** Collect every shadowed seq and replacement range written by compactions. */
function compactionState(events: readonly SessionEvent[]): CompactionState {
  const shadowed = new Set<number>()
  const ranges: { start: number; end: number }[] = []
  for (const event of events) {
    const type = event.type as string
    if (type === 'compaction/summary') {
      const seqs = (event.data as { shadowedSeqs?: unknown }).shadowedSeqs
      if (Array.isArray(seqs)) {
        for (const seq of seqs) {
          if (Number.isSafeInteger(seq) && seq >= 0) shadowed.add(Number(seq))
        }
      }
    } else if (type === 'user/message') {
      const op = (event as { surfaceOp?: unknown }).surfaceOp
      if (typeof op !== 'object' || op === null || (op as { op?: unknown }).op !== 'replace') continue
      if ((event.data as { source?: { kind?: unknown } }).source?.kind !== 'compact-checkpoint') continue
      ranges.push({ start: Number((op as { startSeq: number }).startSeq), end: Number((op as { endSeq: number }).endSeq) })
    }
  }
  return { shadowed, ranges }
}

/** First human prompt event of one turn, when the log still records one. */
function turnPrompt(events: readonly SessionEvent[], turn: number): SessionEvent | undefined {
  const start = events.find(event => event.type === 'turn/start' && event.data.turn === turn)
  if (start === undefined) return undefined
  const next = events.find(event => event.type === 'turn/start' && event.data.turn > turn)
  const limit = next?.seq
  return events.find(event => event.type === 'user/message'
    && event.seq >= start.seq && (limit === undefined || event.seq < limit)
    && (event.data as { source?: { kind?: unknown } }).source?.kind === 'user')
}

/**
 * Whether an earlier compaction already shadowed a turn's prompt.
 * @param events - complete session log.
 * @param turn - host-assigned turn to test.
 * @returns true when the turn is no longer part of the visible surface.
 */
export function hiddenByCompaction(events: readonly SessionEvent[], turn: number): boolean {
  const prompt = turnPrompt(events, turn)
  if (prompt === undefined) return false
  const seq = prompt.seq as number
  const state = compactionState(events)
  if (state.shadowed.has(seq)) return true
  return state.ranges.some(range => range.start <= seq && seq <= range.end)
}

/**
 * Turn-level summary markers: newest compaction per turn boundary. Used by the
 * list command to omit turns an earlier compaction already condensed.
 * @param events - complete session log.
 * @returns set of turns whose first prompt is shadowed.
 */
export function compactedTurns(events: readonly SessionEvent[]): Set<number> {
  const state = compactionState(events)
  const turns = new Set<number>()
  const seen = new Set<number>()
  let current: number | undefined
  for (const event of events) {
    if (event.type === 'turn/start') {
      current = event.data.turn
      continue
    }
    if (event.type === 'turn/end') {
      current = undefined
      continue
    }
    if (event.type !== 'user/message' || current === undefined || seen.has(current)) continue
    if ((event.data as { source?: { kind?: unknown } }).source?.kind !== 'user') continue
    seen.add(current)
    const seq = event.seq as number
    if (state.shadowed.has(seq) || state.ranges.some(range => seq >= range.start && seq <= range.end)) {
      turns.add(current)
    }
  }
  return turns
}

/** Resolve one surface node's event from the loaded log. */
function eventAt(bySeq: ReadonlyMap<number, SessionEvent>, seq: SessionSeq): SessionEvent {
  const event = bySeq.get(seq as number)
  if (event === undefined) throw new Error(`surface seq ${String(seq)} has no loaded event`)
  return event
}

/**
 * Plan the surface span one compaction mode replaces.
 * @param session - live session whose current surface is read.
 * @param events - complete session log at the same cut.
 * @param turn - target turn.
 * @param direction - summarize before or after the turn.
 * @returns the span, or null when the selected side is empty.
 */
export function planCompaction(
  session: Session,
  events: readonly SessionEvent[],
  turn: number,
  direction: CompactionDirection,
): CompactionPlan | null {
  const startEvent = events.find(event => event.type === 'turn/start' && event.data.turn === turn)
  if (startEvent === undefined) throw new RewindError('no-turn', `Turn ${String(turn)} does not exist in this conversation.`)
  const bySeq = new Map<number, SessionEvent>()
  for (const event of events) bySeq.set(event.seq as number, event)
  const nodes = session.surface.nodes
  if (nodes.length === 0) return null
  // The first node may be a protected system prompt; never compact it.
  const head = eventAt(bySeq, nodes[0]!)
  const firstIndex = head.type === 'system/message' ? 1 : 0
  if (firstIndex >= nodes.length) return null
  const nextStart = events.find(event => event.type === 'turn/start' && event.data.turn > turn)
  const limit = nextStart?.seq as number | undefined
  let promptIndex = -1
  for (let index = firstIndex; index < nodes.length; index += 1) {
    const event = eventAt(bySeq, nodes[index]!)
    if (event.type === 'user/message' && event.surfaceOp === 'append'
      && (event.data as { source?: { kind?: unknown } }).source?.kind === 'user'
      && (event.seq as number) >= (startEvent.seq as number)
      && (limit === undefined || (event.seq as number) < limit)) {
      promptIndex = index
      break
    }
  }
  if (promptIndex < 0) {
    // A replacement marker covering the turn means its surface nodes are gone.
    for (let index = firstIndex; index < nodes.length; index += 1) {
      if (covers(eventAt(bySeq, nodes[index]!), startEvent.seq as number)) return null
      if (coverStart(eventAt(bySeq, nodes[index]!)) >= (startEvent.seq as number)) return null
    }
    return null
  }
  if (direction === 'before') {
    if (promptIndex <= firstIndex) return null
    const shadowed = nodes.slice(firstIndex, promptIndex)
    // Injected context before the first human turn is not a conversation to condense.
    const hasHumanTurn = shadowed.some(seq => {
      const event = eventAt(bySeq, seq)
      return event.type === 'user/message'
        && (event.data as { source?: { kind?: unknown } }).source?.kind === 'user'
    })
    if (!hasHumanTurn) return null
    return { turn, direction, start: shadowed[0]!, end: shadowed[shadowed.length - 1]!, shadowed }
  }
  const shadowed = nodes.slice(promptIndex)
  return { turn, direction, start: shadowed[0]!, end: shadowed[shadowed.length - 1]!, shadowed }
}

/** Frame the model summary as the durable checkpoint body. */
function frameSummary(summary: readonly ContentBlock[]): ContentBlock[] {
  return [
    { type: 'text', text: `${CHECKPOINT_PREAMBLE}\n\n${SUMMARY_OPEN_TAG}` },
    ...summary,
    { type: 'text', text: SUMMARY_CLOSE_TAG },
  ]
}

/** Build the replay prefix (system head + shadowed messages) and instruction. */
function summarizationMessages(
  session: Session,
  bySeq: ReadonlyMap<number, SessionEvent>,
  shadowed: readonly SessionSeq[],
): RequestMessage[] {
  const nodes = session.surface.nodes
  const head = nodes.length === 0 ? undefined : bySeq.get(nodes[0] as number)
  const system = head === undefined ? undefined : session.deriveEventMessage(head)
  const messages: RequestMessage[] = []
  if (system !== null && system !== undefined) messages.push(system)
  for (const seq of shadowed) {
    const message = session.deriveEventMessage(eventAt(bySeq, seq))
    if (message !== null) messages.push(message)
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: COMPACTION_INSTRUCTION }] })
  return messages
}

/** Route the summary through the agent's latest routed model. */
function summarizeTarget(agent: CompactionAgentLike, session: Session): { provider: string; model: string } {
  const latest = session.requestHeader()?.config
  if (latest !== undefined && latest.provider.length > 0 && latest.model.length > 0) {
    return { provider: latest.provider, model: latest.model }
  }
  const configured = agent.options
  if (configured?.provider !== undefined && configured.provider.length > 0
    && configured.model !== undefined && configured.model.length > 0) {
    return { provider: configured.provider, model: configured.model }
  }
  throw new RewindError('compaction-unavailable',
    'No provider/model is available for summarization yet. Send one normal turn first.')
}

/** One summarization call's accumulated output. */
interface SummaryCall {
  readonly blocks: ContentBlock[]
  readonly provider: string
  readonly model: string
  readonly usage?: TokenUsage
  readonly finish: FinishReason | undefined
}

/** Run the routed summarization call and collect its text output. */
async function callSummary(
  llm: LlmLike,
  session: Session,
  messages: readonly RequestMessage[],
  provider: string,
  model: string,
  signal: AbortSignal,
): Promise<SummaryCall> {
  const header = session.requestHeader()
  const options: GenerateOptions = {
    provider,
    model,
    messages: [...messages],
    toolHistory: session.toolHistory(),
    ...header?.tools === undefined ? {} : { tools: [...header.tools] },
    maxTokens: SUMMARY_MAX_TOKENS,
    sessionId: session.id,
    purpose: 'compaction',
    signal,
  }
  const closed = new Map<number, ContentBlock>()
  let delta = ''
  let usage: TokenUsage | undefined
  let finish: FinishReason | undefined
  for await (const chunk of llm.stream(options)) {
    if (chunk.type === 'text-delta') {
      delta += chunk.text
    } else if (chunk.type === 'block-end') {
      if (chunk.block.type === 'text') closed.set(chunk.index, chunk.block)
    } else if (chunk.type === 'usage') {
      usage = chunk.usage
    } else if (chunk.type === 'finish') {
      finish = chunk.reason
    }
  }
  const blocks: ContentBlock[] = closed.size > 0
    ? [...closed.entries()].sort((left, right) => left[0] - right[0]).map(entry => entry[1])
    : delta.trim() === '' ? [] : [{ type: 'text', text: delta }]
  return { blocks, provider, model, ...(usage === undefined ? {} : { usage }), finish }
}

/** Reject a terminal summarization failure. */
function summaryFailure(finish: FinishReason | undefined, blocks: readonly ContentBlock[]): Error | undefined {
  if (finish === undefined) return new Error('summarization ended without a finish reason')
  switch (finish.kind) {
    case 'error':
    case 'aborted':
      return new Error('summarization request failed')
    case 'max-tokens':
      return new Error('summarization was truncated at the token cap; try compacting a smaller range')
    default: break
  }
  if (!blocks.some(block => block.type === 'text' && block.text.trim() !== '')) {
    return new Error('summarization produced no text summary content')
  }
  return undefined
}

/** Throw when the selected span is no longer the same replacement target. */
function assertSpanStable(session: Session, plan: CompactionPlan): void {
  const nodes = session.surface.nodes
  const start = nodes.indexOf(plan.start)
  if (start < 0 || start + plan.shadowed.length > nodes.length) {
    throw new RewindError('compaction-changed',
      'The selected history changed while the summary was running. Nothing was replaced; try again.')
  }
  for (let offset = 0; offset < plan.shadowed.length; offset += 1) {
    if (nodes[start + offset] !== plan.shadowed[offset]) {
      throw new RewindError('compaction-changed',
        'The selected history changed while the summary was running. Nothing was replaced; try again.')
    }
  }
}

/**
 * Run one idle-range compaction transaction.
 * @param deps - LLM and token-meter seams resolved from the Host composition.
 * @param session - live session whose surface is replaced.
 * @param events - log used to build the summarization prefix.
 * @param plan - validated span to replace.
 * @param agent - routing options and session owner.
 * @param signal - cancellation for the request.
 * @returns committed compaction facts.
 */
export async function compactPlan(
  deps: { readonly llm: LlmLike; readonly meter: TokenMeterLike },
  session: Session,
  events: readonly SessionEvent[],
  plan: CompactionPlan,
  agent: CompactionAgentLike,
  signal: AbortSignal,
): Promise<CompactionOutcome> {
  if (compactionOpen(events)) {
    throw new RewindError('compaction-busy', 'A context compaction is already running. Wait for it to finish.')
  }
  const bySeq = new Map<number, SessionEvent>()
  for (const event of events) bySeq.set(event.seq as number, event)
  const messages = summarizationMessages(session, bySeq, plan.shadowed)
  const target = summarizeTarget(agent, session)
  const measured = new Map(deps.meter.measure(session).nodes.map(node => [node.seq, node]))
  const shadowedTokenCount = plan.shadowed.reduce((total, seq) => {
    const node = measured.get(seq)
    return total + (node === undefined ? 0 : node.heuristicTokens)
  }, 0)

  const compactionId = randomUUID() as CompactionId
  const lifecycle = { compactionId, turn: null }
  session.append('compaction/start', lifecycle)
  let closed = false
  try {
    const call = await callSummary(deps.llm, session, messages, target.provider, target.model, signal)
    const failure = summaryFailure(call.finish, call.blocks)
    if (failure !== undefined) throw failure
    assertSpanStable(session, plan)
    const summary = call.blocks.filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    const checkpoint = Object.freeze({
      id: randomUUID() as MessageId,
      role: 'user' as const,
      content: frameSummary(summary),
      source: Object.freeze({ kind: 'compact-checkpoint' as const, compactionId }),
    })
    session.append('compaction/summary', {
      compactionId,
      summary,
      shadowedRange: { start: plan.start, end: plan.end },
      shadowedSeqs: [...plan.shadowed],
      shadowedTokenCount,
      provider: call.provider,
      model: call.model,
      maxTokens: SUMMARY_MAX_TOKENS,
      ...call.usage === undefined ? {} : { usage: call.usage },
      rawOutput: summary,
      llmStreamCall: true,
    })
    const appended = session.append('user/message', checkpoint, {
      surfaceOp: { op: 'replace', startSeq: plan.start, endSeq: plan.end },
      sourceEventSeqs: [...plan.shadowed],
    })
    session.append('compaction/end', lifecycle)
    closed = true
    return {
      compactionId,
      summarySeq: appended.seq,
      shadowedItemCount: plan.shadowed.length,
      shadowedTokenCount,
      summaryTokenCount: deps.meter.estimateMessage(checkpoint),
    }
  } catch (error: unknown) {
    if (!closed) {
      try {
        session.append('compaction/end', { ...lifecycle, error: error instanceof Error ? error.message : String(error) })
      } catch {
        // The unmatched start stays as the intentional busy signal.
      }
    }
    if (error instanceof RewindError) throw error
    if (signal.aborted) throw new RewindError('cancelled', 'Compaction was cancelled.')
    throw new RewindError('compaction-failed',
      `Context compaction failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
