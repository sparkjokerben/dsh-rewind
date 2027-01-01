import { randomUUID } from 'node:crypto'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm/message'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import { RewindError } from './types.js'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'rewind-checkpoint': { kind: 'rewind-checkpoint'; turn: number; at: number; cut?: number }
  }
}

export interface SurfaceCut {
  startSeq: SessionSeq
  endSeq: SessionSeq
  shadowed: readonly SessionSeq[]
  turn: number
}

function surfaceOpOf(event: SessionEvent): unknown {
  return (event as { surfaceOp?: unknown }).surfaceOp
}

function isAppend(event: SessionEvent): boolean {
  return surfaceOpOf(event) === 'append'
}

function coverStart(event: SessionEvent): number {
  const op = surfaceOpOf(event)
  if (typeof op === 'object' && op !== null && (op as { op?: unknown }).op === 'replace') {
    return Number((op as { startSeq: number }).startSeq)
  }
  return event.seq as number
}

function covers(event: SessionEvent, seq: number): boolean {
  const op = surfaceOpOf(event)
  if (typeof op !== 'object' || op === null || (op as { op?: unknown }).op !== 'replace') return false
  const range = op as { startSeq: number; endSeq: number }
  return Number(range.startSeq) <= seq && seq <= Number(range.endSeq)
}

export interface RewindMarker {
  turn: number
  seq: number
  cut?: number
}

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
      markers.pop()
      continue
    }
    const accepted = (source.kind === 'rewind-replay' && event.type === 'user/message')
      || (source.kind === 'rewind-cut' && event.type === 'developer/message')
      || (source.kind === 'rewind-checkpoint' && event.type === 'user/message')
    if (!accepted) continue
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

export function hiddenByRewind(events: readonly SessionEvent[], turn: number): boolean {
  const markers = rewindMarkers(events)
  if (markers.length === 0) return false
  const start = events.find(event => event.type === 'turn/start' && event.data.turn === turn)
  if (start === undefined) return false
  const startSeq = start.seq as number
  return markers.some(marker => turn >= marker.turn && startSeq < marker.seq)
}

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
    if (event.type === 'user/message' && isAppend(event)
      && seq >= targetSeq && (nextStartSeq === undefined || seq < nextStartSeq)) {
      index = position
      break
    }
  }
  if (index < 0) {
    for (let position = 0; position < nodes.length; position += 1) {
      const event = eventAt(nodes[position]!)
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
