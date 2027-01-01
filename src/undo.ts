import { createHash } from 'node:crypto'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { ReplayPlan } from './replay.js'
import { openTurn } from './replay.js'
import type { UndoRecord } from './types.js'
import { RewindError } from './types.js'

export function surfaceHash(nodes: readonly number[]): string {
  return createHash('sha256').update(nodes.join(',')).digest('hex')
}

export interface UndoAvailability {
  turn: number
  at: number
  files: boolean
  conversation: boolean
  available: boolean
}

export function planUndo(session: Session, events: readonly SessionEvent[], record: UndoRecord): ReplayPlan {
  const conversation = record.conversation
  if (conversation === undefined) {
    throw new RewindError('no-undo', 'The last rewind did not change the conversation.')
  }
  if (openTurn(events) !== undefined) {
    throw new RewindError('busy', 'The conversation still has an open turn; wait for it to settle before undoing.')
  }
  const nodes = session.surface.nodes
  if (surfaceHash(nodes) !== conversation.surfaceHash) {
    throw new RewindError('undo-stale',
      'The conversation changed after the last rewind; undo is no longer available.')
  }
  const index = nodes.findIndex(seq => (seq as number) === conversation.head)
  if (index < 0) {
    throw new RewindError('undo-stale',
      'The rewind head is no longer on the conversation surface; undo is no longer available.')
  }
  const bySeq = new Map<number, SessionEvent>()
  for (const event of events) bySeq.set(event.seq as number, event)
  const copies: SessionEvent[] = []
  for (const seq of conversation.shadowed) {
    const event = bySeq.get(seq)
    if (event === undefined) {
      throw new RewindError('undo-stale',
        `The restored message ${String(seq)} is no longer in the session log; undo is no longer available.`)
    }
    copies.push(event)
  }
  return {
    turn: record.turn,
    cut: conversation.shadowed[0] ?? conversation.head,
    copies,
    shadowed: nodes.slice(index),
  }
}

export function undoAvailability(
  session: Session,
  events: readonly SessionEvent[],
  record: UndoRecord | undefined,
): UndoAvailability | undefined {
  if (record === undefined) return undefined
  const conversation = record.conversation
  let available = true
  if (conversation !== undefined) {
    available = openTurn(events) === undefined
      && surfaceHash(session.surface.nodes) === conversation.surfaceHash
      && session.surface.nodes.some(seq => (seq as number) === conversation.head)
  }
  return {
    turn: record.turn,
    at: record.at,
    files: record.files !== undefined,
    conversation: conversation !== undefined,
    available,
  }
}
