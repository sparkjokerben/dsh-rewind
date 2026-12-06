/**
 * In-place conversation rewind: replace the model-visible surface suffix with
 * an empty developer cut node. The node produces no model message, so the
 * prompt prefix is unchanged and no rewind marker is left behind.
 */
import { randomUUID } from 'node:crypto'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type {} from '@deepseek-ai/dsh-llm/message'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import { RewindError } from './types.js'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    /** A surface-replacement marker written by a user-initiated rewind. */
    'rewind-checkpoint': { kind: 'rewind-checkpoint'; turn: number; at: number; cut?: number }
  }
}

/** The exact suffix one rewind replaces. */
export interface SurfaceCut {
  /** First surface node of the target turn (or the replacement covering it). */
  startSeq: SessionSeq
  /** Current last surface node. */
  endSeq: SessionSeq
  /** Every shadowed surface node, in surface order. */
  shadowed: readonly SessionSeq[]
  /** Host-assigned turn number the conversation returns to. */
  turn: number
}

/** Read one session event's surface operation without importing runtime helpers. */
function surfaceOpOf(event: SessionEvent): unknown {
  return (event as { surfaceOp?: unknown }).surfaceOp
}

/** Whether one event entered the surface at its own log position. */
function isAppend(event: SessionEvent): boolean {
  return surfaceOpOf(event) === 'append'
}

/** First log position one surface node covers: its own seq, or a replacement range start. */
function coverStart(event: SessionEvent): number {
  const op = surfaceOpOf(event)
  if (typeof op === 'object' && op !== null && (op as { op?: unknown }).op === 'replace') {
    return Number((op as { startSeq: number }).startSeq)
  }
  return event.seq as number
}

/** Whether one surface node is a replacement whose covered range includes a log position. */
function covers(event: SessionEvent, seq: number): boolean {
  const op = surfaceOpOf(event)
  if (typeof op !== 'object' || op === null || (op as { op?: unknown }).op !== 'replace') return false
  const range = op as { startSeq: number; endSeq: number }
  return Number(range.startSeq) <= seq && seq <= Number(range.endSeq)
}

/** One user rewind marker: the turn the conversation returned to and its log position. */
export interface RewindMarker {
  /** Host-assigned turn the rewind returned to before. */
  turn: number
  /** Seq of the event that landed the marker. */
  seq: number
  /** Seq of the target turn's `turn/start`, when the marker records it. */
  cut?: number
}

/**
 * Every user rewind marker in the log, oldest first.
 * @param events - complete session log.
 * @returns markers written by earlier rewinds or replays.
 */
export function rewindMarkers(events: readonly SessionEvent[]): RewindMarker[] {
  const markers: RewindMarker[] = []
  for (const event of events) {
    const op = surfaceOpOf(event)
    const replaces = typeof op === 'object' && op !== null && (op as { op?: unknown }).op === 'replace'
    if (op !== 'append' && !replaces) continue
    const data = event.data as {
      source?: { kind?: unknown; turn?: unknown; cut?: unknown }
      message?: { source?: { kind?: unknown; turn?: unknown; cut?: unknown } }
    }
    let source: { kind?: unknown; turn?: unknown; cut?: unknown } | undefined
    if (event.type === 'user/message') source = data.source
    else if (event.type === 'developer/message') source = data.message?.source
    else continue
    if (source === undefined) continue
    if (source.kind === 'rewind-undo') {
      // Undo restores the surface the marker before it replaced.
      markers.pop()
      continue
    }
    if (source.kind === 'rewind-replay' && event.type === 'user/message') {
      // The first replayed message replaced (or, with nothing to cut,
      // appended to) the conversation tail.
    } else if (source.kind === 'rewind-cut' && event.type === 'developer/message') {
      // The fallback cut node when the first rebuilt node cannot replace.
    } else if (source.kind === 'rewind-checkpoint' && event.type === 'user/message') {
      // A normal in-place rewind marker.
    } else {
      continue
    }
    const turn = Number(source.turn)
    if (!Number.isSafeInteger(turn) || turn < 0) continue
    const cut = Number(source.cut)
    markers.push({
      turn,
      seq: event.seq as number,
      ...(Number.isSafeInteger(cut) && cut >= 0 ? { cut } : {}),
    })
  }
  return markers
}

/**
 * Whether an earlier rewind already hid a turn's start. A turn stays hidden
 * when a marker returned to that turn or an earlier one after the turn began;
 * turns created after a marker are visible again.
 * @param events - complete session log.
 * @param turn - host-assigned turn to test.
 * @returns true when the turn is no longer part of the visible conversation.
 */
export function hiddenByRewind(events: readonly SessionEvent[], turn: number): boolean {
  const markers = rewindMarkers(events)
  if (markers.length === 0) return false
  const start = events.find(event => event.type === 'turn/start' && event.data.turn === turn)
  if (start === undefined) return false
  const startSeq = start.seq as number
  return markers.some(marker => turn >= marker.turn && startSeq < marker.seq)
}

/**
 * Whether the log ends inside an open compaction bracket. A rewind must not
 * replace the surface while compaction owns it.
 * @param events - complete session log.
 * @returns true when the newest bracket has no close.
 */
export function compactionOpen(events: readonly SessionEvent[]): boolean {
  let boundary = 0
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if ((events[index]!.type as string) === 'session/end-seed') {
      boundary = index + 1
      break
    }
  }
  for (let index = events.length - 1; index >= boundary; index -= 1) {
    const type = events[index]!.type as string
    if (type === 'compaction/end') return false
    if (type === 'compaction/start') return true
  }
  return false
}

/**
 * Compute the surface suffix a rewind to the start of one turn must replace.
 * The cut is the turn's first appended human message; when a previous
 * compaction or rewind already shadowed it, the cut is the replacement node
 * covering it. System prompt nodes are never the cut.
 * @param session - live session whose current surface is used.
 * @param events - complete session log at the same cut.
 * @param turn - host-assigned target turn.
 * @returns the cut, or null when the surface already ends before that turn.
 */
export function computeSurfaceCut(
  session: Session,
  events: readonly SessionEvent[],
  turn: number,
): SurfaceCut | null {
  const turnStart = events.find(event => event.type === 'turn/start' && event.data.turn === turn)
  if (turnStart === undefined) throw new RewindError('no-turn', `Turn ${String(turn)} does not exist in this conversation.`)
  if (!events.some(event => event.type === 'turn/end' && event.data.turn === turn)) {
    throw new RewindError('busy', `Turn ${String(turn)} has not finished yet. Stop it before rewinding.`)
  }
  if (compactionOpen(events)) {
    throw new RewindError('busy', 'A context compaction is in progress. Wait for it to finish before rewinding.')
  }
  const nodes = session.surface.nodes
  if (nodes.length === 0) return null
  const bySeq = new Map<number, SessionEvent>()
  for (const event of events) bySeq.set(event.seq as number, event)
  const eventAt = (seq: SessionSeq): SessionEvent => {
    const event = bySeq.get(seq as number)
    if (event === undefined) throw new Error(`surface seq ${String(seq)} has no loaded event`)
    return event
  }
  const targetSeq = turnStart.seq as number
  const nextStartEvent = events.find(event => event.type === 'turn/start' && event.data.turn > turn)
  const nextStartSeq = nextStartEvent?.seq as number | undefined
  let index = -1
  for (let position = 0; position < nodes.length; position += 1) {
    const event = eventAt(nodes[position]!)
    const seq = event.seq as number
    // Only this turn's own prompt qualifies: a later turn's prompt lies past
    // the next boundary and must not be mistaken for the cut.
    if (event.type === 'user/message' && isAppend(event)
      && seq >= targetSeq && (nextStartSeq === undefined || seq < nextStartSeq)) {
      index = position
      break
    }
  }
  if (index < 0) {
    for (let position = 0; position < nodes.length; position += 1) {
      const event = eventAt(nodes[position]!)
      // A replacement covering the target turn already hides it: replace that
      // marker rather than leaving a summary of the rewound work in context.
      if (covers(event, targetSeq) || coverStart(event) >= targetSeq) {
        index = position
        break
      }
    }
  }
  if (index < 0) return null
  while (index < nodes.length && eventAt(nodes[index]!).type === 'system/message') index += 1
  if (index >= nodes.length) return null
  const startSeq = nodes[index]!
  const endSeq = nodes[nodes.length - 1]!
  return { startSeq, endSeq, shadowed: nodes.slice(index), turn }
}

/**
 * Append the empty developer cut that truncates the model surface. It leaves
 * no model message and no user-visible rewind marker.
 * @param session - live session being rewound.
 * @param cut - surface suffix to replace.
 * @param at - epoch milliseconds of the target turn start.
 * @returns seq of the appended cut event.
 */
export function appendRewindCut(
  session: Session,
  cut: SurfaceCut,
  at: number,
  turnStart: number = cut.startSeq as number,
): SessionSeq {
  const data = {
    turn: cut.turn,
    step: 0,
    message: {
      id: `rewind-cut-${randomUUID()}` as MessageId,
      role: 'developer' as const,
      content: [],
      source: { kind: 'rewind-cut' as const, turn: cut.turn, at, cut: turnStart },
    },
  }
  const appended = session.append('developer/message', data, {
    surfaceOp: { op: 'replace', startSeq: cut.startSeq, endSeq: cut.endSeq },
    sourceEventSeqs: [...cut.shadowed],
  })
  return appended.seq
}
