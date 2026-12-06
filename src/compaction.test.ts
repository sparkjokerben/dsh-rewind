/** Idle-range compaction planning, transaction, and failure isolation. */
import { describe, expect, it } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import {
  compactPlan, compactedTurns, hiddenByCompaction, planCompaction,
  type LlmLike, type TokenMeterLike,
} from './compaction.js'
import { RewindError } from './types.js'

const T0 = 1_800_000_000_000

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

/** Two completed turns with one prompt each. */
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
function makeSession(events: unknown[] = twoTurns()): Session {
  return Session.create('session-compact' as SessionId, events as readonly SessionEvent[])
}

/** LLM stream yielding text and a terminal reason. */
function fakeLlm(text: string, finish: StreamChunk = { type: 'finish', reason: { kind: 'stop' } }): LlmLike {
  return {
    stream: async function* () {
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
      yield finish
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

describe('planCompaction', () => {
  it('selects the conversation before the target turn', () => {
    const session = makeSession()
    const plan = planCompaction(session, session.snapshotEvents(), 2, 'before')
    expect(plan).toMatchObject({ turn: 2, direction: 'before', start: 1, end: 1 })
    expect(plan?.shadowed).toEqual([1])
  })

  it('selects the target turn and everything after it', () => {
    const session = makeSession()
    const plan = planCompaction(session, session.snapshotEvents(), 2, 'after')
    expect(plan).toMatchObject({ turn: 2, direction: 'after', start: 4, end: 4 })
  })

  it('returns null when nothing lies on the selected side', () => {
    const session = makeSession()
    expect(planCompaction(session, session.snapshotEvents(), 1, 'before')).toBeNull()
  })

  it('reports an older completion after the summary lands', () => {
    const session = makeSession()
    const events = session.snapshotEvents()
    expect(hiddenByCompaction(events, 2)).toBe(false)
    expect([...compactedTurns(events)]).toEqual([])
  })
})

describe('compactPlan', () => {
  it('lands a standard compaction checkpoint and shrinks the surface', async () => {
    const session = makeSession()
    const events = session.snapshotEvents()
    const plan = planCompaction(session, events, 2, 'before')
    if (plan === null) throw new Error('expected a plan')
    const outcome = await compactPlan(
      { llm: fakeLlm('## Summary\n- worked'), meter: fakeMeter() },
      session,
      events,
      plan,
      { session, options: { provider: 'p', model: 'm' } },
      new AbortController().signal,
    )
    expect(outcome.shadowedItemCount).toBe(1)
    expect(outcome.shadowedTokenCount).toBe(12)
    const log = session.snapshotEvents()
    const types = log.slice(events.length).map(event => event.type)
    expect(types).toEqual(['compaction/start', 'compaction/summary', 'user/message', 'compaction/end'])
    const summary = log.find(event => event.type === 'compaction/summary')
    expect(summary?.data).toMatchObject({ provider: 'p', model: 'm', shadowedTokenCount: 12 })
    const checkpoint = log.find(event => event.type === 'user/message' && event.seq === outcome.summarySeq)
    expect(checkpoint?.data).toMatchObject({ source: { kind: 'compact-checkpoint' } })
    expect(session.surface.nodes).toEqual([outcome.summarySeq, 4])
    expect(hiddenByCompaction(session.snapshotEvents(), 1)).toBe(true)
    expect(hiddenByCompaction(session.snapshotEvents(), 2)).toBe(false)
  })

  it('closes the bracket with the error and leaves the surface intact', async () => {
    const session = makeSession()
    const events = session.snapshotEvents()
    const plan = planCompaction(session, events, 2, 'after')
    if (plan === null) throw new Error('expected a plan')
    const llm = fakeLlm('ignored', { type: 'finish', reason: { kind: 'max-tokens' } })
    await expect(compactPlan(
      { llm, meter: fakeMeter() },
      session,
      events,
      plan,
      { session, options: { provider: 'p', model: 'm' } },
      new AbortController().signal,
    )).rejects.toBeInstanceOf(RewindError)
    expect(session.surface.nodes).toEqual([1, 4])
    const end = session.snapshotEvents().at(-1) as { type?: string; data?: { error?: unknown } } | undefined
    expect(end?.type).toBe('compaction/end')
    expect(typeof end?.data?.error).toBe('string')
  })

  it('refuses an already open compaction bracket', async () => {
    const session = makeSession()
    const events = session.snapshotEvents()
    const plan = planCompaction(session, events, 2, 'before')
    if (plan === null) throw new Error('expected a plan')
    session.append('compaction/start', { compactionId: 'busy' as never, turn: null })
    await expect(compactPlan(
      { llm: fakeLlm('x'), meter: fakeMeter() },
      session,
      [...events, ...session.snapshotEvents().slice(events.length)],
      plan,
      { session, options: { provider: 'p', model: 'm' } },
      new AbortController().signal,
    )).rejects.toMatchObject({ code: 'compaction-busy' })
  })

  it('requires a routed provider and model', async () => {
    const session = makeSession()
    const events = session.snapshotEvents()
    const plan = planCompaction(session, events, 2, 'before')
    if (plan === null) throw new Error('expected a plan')
    await expect(compactPlan(
      { llm: fakeLlm('x'), meter: fakeMeter() },
      session,
      events,
      plan,
      { session },
      new AbortController().signal,
    )).rejects.toMatchObject({ code: 'compaction-unavailable' })
  })
})
