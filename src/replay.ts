/**
 * Replay a turn prefix that a compaction removed from the model surface.
 *
 * DSH's surface fold cannot un-shadow a replaced range, so the only way to
 * return to a pre-compaction turn inside the same Session is to rebuild the
 * prefix. An empty developer cut node replaces the compacted tail and every
 * rebuilt message is appended after it as a fresh append-surface copy, so the
 * native Chat can render user copies; the head carries a local source marker
 * so the browser can hide the old tail and the copies without a separate
 * surface marker. Copies keep their original message source.
 */
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { Message } from '@deepseek-ai/dsh-llm/message'
import type {} from '@deepseek-ai/dsh-llm/message'
import type { Session, SessionEvent, SessionEventInput, SessionSeq } from '@deepseek-ai/dsh-session'
import { randomUUID } from 'node:crypto'
import { RewindError } from './types.js'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    /** The first replayed message: a normal user message plus replay metadata. */
    'rewind-replay': { kind: 'rewind-replay'; turn: number; cut: number; at?: number }
  }
}

/** One planned replay of a compacted conversation prefix. */
export interface ReplayPlan {
  /** Host-assigned turn the conversation returns to before. */
  turn: number
  /** Seq of the target turn's `turn/start`; the transcript range starts here. */
  cut: number
  /** Desired surface events appended after the empty cut head, in surface order. */
  copies: readonly SessionEvent[]
  /** Current surface suffix the head replaces, in surface order. */
  shadowed: readonly SessionSeq[]
}

/** Read one event's surface operation without importing runtime helpers. */
function surfaceOpOf(event: SessionEvent): unknown {
  return (event as { surfaceOp?: unknown }).surfaceOp
}

/**
 * Fold the surface node list of one event window. This mirrors the core fold
 * for node membership only; message projections never change nodes.
 * @param events - contiguous log events starting at seq 0.
 * @returns surface event seqs in model-visible order.
 */
export function foldSurfaceNodes(events: readonly SessionEvent[]): SessionSeq[] {
  const nodes: SessionSeq[] = []
  for (const event of events) {
    const op = surfaceOpOf(event)
    if (op === undefined) continue
    if (op === 'append') {
      nodes.push(event.seq)
      continue
    }
    if (typeof op !== 'object' || op === null || (op as { op?: unknown }).op !== 'replace') {
      throw new RewindError('conversation-unavailable', `Unknown surface operation on event ${String(event.seq)}.`)
    }
    const range = op as { startSeq: unknown; endSeq: unknown }
    const startSeq = Number(range.startSeq)
    const endSeq = Number(range.endSeq)
    const start = nodes.indexOf(startSeq as SessionSeq)
    const end = nodes.indexOf(endSeq as SessionSeq)
    if (!Number.isSafeInteger(startSeq) || !Number.isSafeInteger(endSeq) || start < 0 || end < 0 || start > end) {
      throw new RewindError('conversation-unavailable',
        `The log's surface history around event ${String(event.seq)} cannot be replayed safely.`)
    }
    nodes.splice(start, end - start + 1, event.seq)
  }
  return nodes
}

/**
 * Plan one same-session replay to the state before a turn whose surface was
 * condensed by a compaction.
 * @param session - live session whose current surface is authoritative.
 * @param events - complete session log at the same cut.
 * @param turn - host-assigned target turn.
 * @param cut - seq of the target turn's `turn/start`.
 * @returns the replay plan.
 * @throws RewindError when the desired prefix cannot be reconstructed.
 */
export function planReplay(
  session: Session,
  events: readonly SessionEvent[],
  turn: number,
  cut: number,
): ReplayPlan {
  if (events.length === 0 || (events[0]!.seq as number) !== 0) {
    throw new RewindError('conversation-unavailable', 'The conversation log is not fully loaded for a replay.')
  }
  if (openTurn(events) !== undefined) {
    throw new RewindError('busy', 'The conversation still has an open turn; wait for it to settle before rewinding.')
  }
  if (!Number.isSafeInteger(cut) || cut < 0 || cut > events.length) {
    throw new RewindError('conversation-unavailable', `Turn ${String(turn)} has no usable replay boundary.`)
  }
  const current = foldSurfaceNodes(events)
  const live = session.surface.nodes
  if (current.length !== live.length || current.some((seq, index) => seq !== (live[index] as number))) {
    throw new RewindError('conversation-unavailable',
      'The live conversation surface does not match the loaded log; retry after the session settles.')
  }
  const bySeq = new Map<number, SessionEvent>()
  for (const event of events) bySeq.set(event.seq as number, event)
  const lookup = (seq: SessionSeq): SessionEvent => {
    const event = bySeq.get(seq as number)
    if (event === undefined) {
      throw new RewindError('conversation-unavailable', `Replay source event ${String(seq)} is not loaded.`)
    }
    return event
  }
  // Preserve the current leading system prompt: the replay restores
  // conversation messages, not the agent's current prompt.
  let systemEnd = 0
  while (systemEnd < current.length && lookup(current[systemEnd]!).type === 'system/message') systemEnd += 1
  const currentConversation = current.slice(systemEnd)
  // Old rewind markers are trace, not conversation: drop them from the
  // rebuilt prefix so a later rewind leaves none in the model context.
  const desiredConversation = foldSurfaceNodes(events.slice(0, cut)).filter(seq => {
    const event = lookup(seq)
    if (event.type === 'system/message') return false
    if (event.type !== 'user/message') return true
    const source = (event.data as { source?: { kind?: unknown } }).source
    return source?.kind !== 'rewind-checkpoint'
  })
  let common = 0
  while (common < desiredConversation.length && common < currentConversation.length
    && desiredConversation[common] === currentConversation[common]) common += 1
  const desiredTail = desiredConversation.slice(common)
  const currentTail = currentConversation.slice(common)
  // Every rebuilt message is appended after an empty developer cut node: an
  // appended user copy is a normal append-surface message the native Chat
  // renders, while a replacement-origin pivot has no user row to render.
  return {
    turn,
    cut,
    copies: desiredTail.map(lookup),
    shadowed: currentTail,
  }
}

/** Give a copied message a fresh identity so it cannot collide with its source. */
function replayMessageId(original: unknown, seq: number): MessageId {
  return `rewind-replay-${String(seq)}-${String(original)}` as MessageId
}

/** Clone one projected message with a fresh identity, keeping its source. */
function copyMessage(message: Message, seq: number): Message {
  const copy = structuredClone(message) as unknown as Record<string, unknown>
  copy['id'] = replayMessageId(copy['id'], seq)
  return copy as unknown as Message
}

/** Clone one surface event (with its projected message) into an append input. */
function copyInput(event: SessionEvent, projected: Message): SessionEventInput {
  if (event.type === 'user/message') {
    const message = copyMessage(projected, event.seq as number)
    return ['user/message', message, { surfaceOp: 'append' }] as unknown as SessionEventInput
  }
  const data = structuredClone(event.data) as Record<string, unknown>
  data['message'] = copyMessage(projected, event.seq as number)
  if (event.type === 'assistant/message') {
    // Provider stream evidence is audit-only; the model needs the message.
    data['stream'] = []
    delete data['usage']
  }
  return [event.type, data, { surfaceOp: 'append' }] as unknown as SessionEventInput
}

/** One tool invocation advertised by a projected assistant message. */
interface AdvertisedCall {
  readonly id: string
  readonly name: string
  readonly arguments: string
}

/** Advertised tool calls of one projected assistant message. */
function advertisedCalls(message: Message): AdvertisedCall[] {
  const calls: AdvertisedCall[] = []
  for (const block of message.content) {
    if (block.type !== 'tool-call') continue
    calls.push({ id: block.id as string, name: block.name, arguments: block.arguments })
  }
  return calls
}

/** Whether the log ends with an open turn the synthetic envelope would conflict with. */
export function openTurn(events: readonly SessionEvent[]): number | undefined {
  let current: number | undefined
  for (const event of events) {
    if (event.type === 'turn/start') current = event.data.turn
    else if (event.type === 'turn/end' && event.data.turn === current) current = undefined
  }
  return current
}

/** Next host turn number, used only for the internal replay envelope. */
function nextTurn(events: readonly SessionEvent[]): number {
  let last = 0
  for (const event of events) {
    if (event.type === 'turn/start') last = Math.max(last, event.data.turn)
  }
  return last + 1
}

/**
 * Enclosing turn and step of each log event. An event logged before the
 * turn's first step/start (an older log shape) belongs to that first step;
 * a turn that never opens a step uses step 0.
 */
function positionsOf(events: readonly SessionEvent[]): Map<number, string> {
  const positions = new Map<number, string>()
  let turn: number | undefined
  let step: number | undefined
  let pending: number[] = []
  const flush = (): void => {
    if (turn === undefined) return
    for (const seq of pending) positions.set(seq, `${turn}:${step ?? 0}`)
    pending = []
  }
  for (const event of events) {
    if (event.type === 'turn/start') {
      if (turn !== undefined) flush()
      turn = event.data.turn
      step = undefined
      continue
    }
    if (event.type === 'step/start') {
      step = event.data.step
      flush()
      positions.set(event.seq as number, `${turn ?? 0}:${step}`)
      continue
    }
    if (event.type === 'step/end') {
      flush()
      step = undefined
      continue
    }
    if (event.type === 'turn/end') {
      if (event.data.turn === turn) {
        flush()
        turn = undefined
        step = undefined
      }
      continue
    }
    if (turn === undefined) continue
    if (step === undefined) pending.push(event.seq as number)
    else positions.set(event.seq as number, `${turn}:${step}`)
  }
  return positions
}

/** Original seq encoded in a replay copy's message id. */
function replayOriginOfEvent(event: SessionEvent): number | undefined {
  const data = event.data as Record<string, unknown>
  const message = event.type === 'user/message'
    ? data
    : data['message'] as Record<string, unknown> | undefined
  const id = message === undefined ? undefined : message['id']
  if (typeof id !== 'string') return undefined
  const matched = /^rewind-replay-(\d+)-/.exec(id)
  if (matched === null) return undefined
  const seq = Number(matched[1])
  return Number.isSafeInteger(seq) && seq >= 0 ? seq : undefined
}

/** Follow a copy's id chain to the event it ultimately restores. */
function replaySourceOf(event: SessionEvent, bySeq: ReadonlyMap<number, SessionEvent>): SessionEvent {
  let current = event
  const seen = new Set<number>()
  while (true) {
    const seq = replayOriginOfEvent(current)
    if (seq === undefined || seen.has(seq)) return current
    const next = bySeq.get(seq)
    if (next === undefined) return current
    seen.add(seq)
    current = next
  }
}

/** Native turn:step of the event a copy ultimately restores, when it has one. */
function logicalKeyOf(
  event: SessionEvent,
  bySeq: ReadonlyMap<number, SessionEvent>,
  positions: ReadonlyMap<number, string>,
): string | undefined {
  const source = replaySourceOf(event, bySeq)
  if (source.type === 'assistant/message') {
    const data = source.data as { turn?: unknown; step?: unknown }
    if (typeof data.turn === 'number' && typeof data.step === 'number') return `${data.turn}:${data.step}`
  }
  return positions.get(source.seq as number)
}

/** One replay append member with the internal turn tag ignored by the picker. */
function envelopeInput(type: 'turn/start' | 'step/start' | 'step/end' | 'turn/end', data: unknown): SessionEventInput {
  return [type, data] as unknown as SessionEventInput
}

/** The call id of one projected tool message. */
function toolCallId(message: Message): string | undefined {
  return message.role === 'tool' ? String(message.toolCallId) : undefined
}

/** Source kind written on the empty cut head of a rebuild. */
export type ReplayHeadKind = 'rewind-cut' | 'rewind-undo'

/** One appended replay: its cut head and the synthetic envelope turn. */
export interface ReplayAppend {
  /** Seq of the appended cut head. */
  head: SessionSeq
  /** Synthetic turn opened around the cut head and the copies. */
  turn: number
}

/**
 * Append one replay: an empty developer cut node replaces the compacted tail
 * and every rebuilt message is appended after it as a fresh copy. No separate
 * surface marker is written.
 *
 * The cut node and assistant copies require an open turn and step, so the
 * replay writes a tagged internal turn around the output. The tag keeps that
 * turn out of the picker and its assistant messages carry the matching
 * tool/call events, so a reload accepts the log.
 * @param session - live session to append to.
 * @param plan - validated replay plan.
 * @param at - epoch milliseconds of the target turn start.
 * @param headKind - source kind of the cut head; `rewind-undo` marks an undo
 * of the previous rewind instead of a new rewind.
 * @returns the cut head's seq and the synthetic envelope turn.
 */
export function appendReplay(
  session: Session,
  plan: ReplayPlan,
  at: number,
  headKind: ReplayHeadKind = 'rewind-cut',
): ReplayAppend {
  const events = session.snapshotEvents()
  if (openTurn(events) !== undefined) {
    throw new RewindError('busy', 'The conversation still has an open turn; wait for it to settle before rewinding.')
  }
  const copies: { event: SessionEvent; projected: Message }[] = []
  for (const event of plan.copies) {
    const projected = session.deriveEventMessage(event)
    if (projected !== null) copies.push({ event, projected })
  }
  const syntheticTurn = nextTurn(events)
  const bySeq = new Map<number, SessionEvent>()
  for (const event of events) bySeq.set(event.seq as number, event)
  const positions = positionsOf(events)
  const advertised = new Set<string>()
  let step = 1
  let logicalKey: string | undefined
  const inputs: SessionEventInput[] = [
    envelopeInput('turn/start', { turn: syntheticTurn, rewindReplay: true }),
    envelopeInput('step/start', { turn: syntheticTurn, step }),
  ]
  // The native Chat keys one Assistant node per turn:step, so every restored
  // turn/step gets its own envelope step; otherwise later replies in the same
  // step overwrite earlier ones and vanish from actual history. Nested replays
  // copy earlier copies, so resolve each chain to its ultimate event.
  const openSourceStep = (event: SessionEvent): void => {
    const next = logicalKeyOf(event, bySeq, positions)
    if (next !== undefined && logicalKey !== undefined && next !== logicalKey) {
      inputs.push(envelopeInput('step/end', { turn: syntheticTurn, step }))
      step += 1
      inputs.push(envelopeInput('step/start', { turn: syntheticTurn, step }))
      // Tool calls belong to their own source step; the next step starts clean.
      advertised.clear()
    }
    if (next !== undefined) logicalKey = next
  }
  const head = {
    turn: syntheticTurn,
    step,
    message: {
      id: `rewind-replay-cut-${randomUUID()}` as MessageId,
      role: 'developer',
      content: [],
      source: { kind: headKind, turn: plan.turn, cut: plan.cut, at },
    },
  }
  const intent = plan.shadowed.length === 0
    ? { surfaceOp: 'append' as const }
    : {
      surfaceOp: {
        op: 'replace' as const,
        startSeq: plan.shadowed[0]!,
        endSeq: plan.shadowed[plan.shadowed.length - 1]!,
      },
      sourceEventSeqs: [...plan.shadowed],
    }
  const headIndex = inputs.length
  inputs.push(['developer/message', head, intent] as unknown as SessionEventInput)
  // Every copied tool result must pair with an advertised call in the same
  // step; a call whose result did not enter the rebuilt surface is dropped
  // from the assistant copy so the reload validator still accepts the log.
  const resultIds = new Set<string>()
  for (const { event, projected } of copies) {
    if (event.type !== 'tool/result') continue
    const callId = toolCallId(projected)
    if (callId !== undefined) resultIds.add(callId)
  }
  for (const { event, projected } of copies) {
    openSourceStep(event)
    if (event.type === 'user/message') {
      inputs.push(copyInput(event, projected))
      continue
    }
    if (event.type === 'assistant/message') {
      const message = copyMessage(projected, event.seq as number)
      const calls = advertisedCalls(message)
      const kept = calls.filter(call => resultIds.has(call.id))
      let copy = message
      if (kept.length !== calls.length) {
        const keep = new Set(kept.map(call => call.id))
        copy = { ...message, content: message.content.filter(block => block.type !== 'tool-call' || keep.has(block.id as string)) }
      }
      const data = structuredClone(event.data) as Record<string, unknown>
      data['message'] = copy
      data['stream'] = []
      delete data['usage']
      data['turn'] = syntheticTurn
      data['step'] = step
      inputs.push([event.type, data, { surfaceOp: 'append' }] as unknown as SessionEventInput)
      for (const call of kept) {
        advertised.add(call.id)
        inputs.push(['tool/call', {
          turn: syntheticTurn,
          step,
          callId: call.id,
          name: call.name,
          arguments: call.arguments,
        }] as unknown as SessionEventInput)
      }
      continue
    }
    if (event.type === 'tool/result') {
      const callId = toolCallId(projected)
      if (callId === undefined || !advertised.has(callId)) continue
      const data = structuredClone(event.data) as Record<string, unknown>
      data['message'] = copyMessage(projected, event.seq as number)
      data['turn'] = syntheticTurn
      data['step'] = step
      inputs.push([event.type, data, { surfaceOp: 'append' }] as unknown as SessionEventInput)
      continue
    }
    if (event.type === 'developer/message') {
      const data = structuredClone(event.data) as Record<string, unknown>
      data['message'] = copyMessage(projected, event.seq as number)
      data['turn'] = syntheticTurn
      data['step'] = step
      inputs.push([event.type, data, { surfaceOp: 'append' }] as unknown as SessionEventInput)
      continue
    }
    inputs.push(copyInput(event, projected))
  }
  inputs.push(envelopeInput('step/end', { turn: syntheticTurn, step }))
  inputs.push(envelopeInput('turn/end', { turn: syntheticTurn, reason: { kind: 'completed' } }))
  const appended = session.append(inputs)
  return { head: appended[headIndex]!.seq, turn: syntheticTurn }
}
