/** Surface-replacement tests against a real detached Session. */
import { describe, expect, it } from 'vitest'
import { createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import { RewindError } from './types.js'
import { appendRewindCut, compactionOpen, computeSurfaceCut, hiddenByRewind, rewindMarkers } from './surface.js'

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

/** One appended system prompt event. */
function systemEvent(seq: number, time: number, text: string): unknown {
  return { type: 'system/message', seq, time, data: { turn: 1, step: 1, message: createSystemMessage(text) }, surfaceOp: 'append' }
}

/** One turn boundary event pair member. */
function turnStart(seq: number, time: number, turn: number): unknown {
  return { type: 'turn/start', seq, time, data: { turn } }
}

/** One completed turn boundary. */
function turnEnd(seq: number, time: number, turn: number): unknown {
  return { type: 'turn/end', seq, time, data: { turn, reason: { kind: 'completed' } } }
}

/** Build a live session from synthetic events. */
function makeSession(events: unknown[]): Session {
  return Session.create('session-test' as SessionId, events as readonly SessionEvent[])
}

/** Two completed turns without a system prompt. */
function twoTurns(): unknown[] {
  return [
    turnStart(0, T0, 1),
    userEvent(1, T0 + 1, 'first prompt'),
    turnEnd(2, T0 + 2, 1),
    turnStart(3, T0 + 3, 2),
    userEvent(4, T0 + 4, 'second prompt'),
    turnEnd(5, T0 + 5, 2),
  ]
}

describe('rewind markers', () => {
  it('recognizes the fallback cut node as a marker', () => {
    const events = [
      turnStart(0, T0, 1),
      {
        type: 'developer/message', seq: 1, time: T0 + 1, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 },
        data: {
          turn: 1, step: 0,
          message: {
            id: 'rewind-replay-cut-1', role: 'developer', content: [],
            source: { kind: 'rewind-cut', turn: 1, cut: 0 },
          },
        },
      },
    ]
    expect(rewindMarkers(events as unknown as readonly SessionEvent[])).toEqual([{ turn: 1, seq: 1, cut: 0 }])
  })

  it('pops the last marker when an undo marker follows it', () => {
    const events = [
      turnStart(0, T0, 1),
      userEvent(1, T0 + 1, 'first prompt'),
      turnEnd(2, T0 + 2, 1),
      turnStart(3, T0 + 3, 2),
      userEvent(4, T0 + 4, 'second prompt'),
      turnEnd(5, T0 + 5, 2),
      {
        type: 'user/message', seq: 6, time: T0 + 6,
        data: createUserMessage({ content: [], source: { kind: 'rewind-replay', turn: 2, cut: 3 } }),
        surfaceOp: { op: 'replace', startSeq: 3, endSeq: 5 },
        sourceEventSeqs: [3, 4, 5],
      },
      {
        type: 'developer/message', seq: 7, time: T0 + 7,
        data: {
          turn: 3, step: 0,
          message: {
            id: 'rewind-replay-cut-2', role: 'developer', content: [],
            source: { kind: 'rewind-undo', turn: 2, cut: 3 },
          },
        },
        surfaceOp: { op: 'replace', startSeq: 6, endSeq: 6 },
        sourceEventSeqs: [6],
      },
    ]
    const log = events as unknown as readonly SessionEvent[]
    expect(rewindMarkers(log)).toEqual([])
    expect(hiddenByRewind(log, 2)).toBe(false)
  })
})

describe('computeSurfaceCut', () => {
  it('cuts at the selected turn prompt and replaces through the surface tail', () => {
    const session = makeSession(twoTurns())
    const cut = computeSurfaceCut(session, session.snapshotEvents(), 2)
    expect(cut).not.toBeNull()
    expect(cut?.startSeq).toBe(4)
    expect(cut?.endSeq).toBe(4)
    expect(cut?.shadowed).toEqual([4])
  })

  it('keeps the system prompt node outside the cut', () => {
    const session = makeSession([
      turnStart(0, T0, 1),
      systemEvent(1, T0 + 1, 'system'),
      userEvent(2, T0 + 2, 'prompt'),
      turnEnd(3, T0 + 3, 1),
    ])
    const cut = computeSurfaceCut(session, session.snapshotEvents(), 1)
    expect(cut?.startSeq).toBe(2)
    const cutSeq = appendRewindCut(session, cut!, T0)
    expect(session.surface.nodes).toEqual([1, cutSeq])
    expect(session.deriveMessages().map(message => message.role)).toEqual(['system'])
  })

  it('reports a turn that has not finished', () => {
    const session = makeSession([turnStart(0, T0, 1), userEvent(1, T0 + 1, 'prompt')])
    expect(() => computeSurfaceCut(session, session.snapshotEvents(), 1)).toThrow(RewindError)
  })

  it('rejects a turn that does not exist', () => {
    const session = makeSession(twoTurns())
    expect(() => computeSurfaceCut(session, session.snapshotEvents(), 9)).toThrow(/does not exist/)
  })

  it('cuts at a replacement covering the target turn instead of leaving its summary', () => {
    const session = makeSession([
      turnStart(0, T0, 1),
      userEvent(1, T0 + 1, 'one'),
      turnEnd(2, T0 + 2, 1),
      turnStart(3, T0 + 3, 2),
      userEvent(4, T0 + 4, 'two'),
      turnEnd(5, T0 + 5, 2),
      {
        type: 'user/message', seq: 6, time: T0 + 6,
        data: createUserMessage({ content: [{ type: 'text', text: 'compacted summary' }], source: { kind: 'user' } }),
        surfaceOp: { op: 'replace', startSeq: 1, endSeq: 4 },
        sourceEventSeqs: [1, 4],
      },
      turnStart(7, T0 + 7, 3),
      userEvent(8, T0 + 8, 'three'),
      turnEnd(9, T0 + 9, 3),
    ])
    const cut = computeSurfaceCut(session, session.snapshotEvents(), 2)
    expect(cut?.startSeq).toBe(6)
    expect(session.surface.nodes).toEqual([6, 8])
  })

  it('cuts at the replacement node when the target turn is already shadowed', () => {
    const session = makeSession(twoTurns())
    const first = computeSurfaceCut(session, session.snapshotEvents(), 2)
    expect(first).not.toBeNull()
    appendRewindCut(session, first!, T0 + 3)
    const events = session.snapshotEvents()
    const again = computeSurfaceCut(session, events, 2)
    expect(again?.startSeq).toBe(events.at(-1)?.seq)
    expect(again?.shadowed).toHaveLength(1)
  })
})

describe('appendRewindCut', () => {
  it('appends one empty cut event carrying every shadowed node', () => {
    const session = makeSession(twoTurns())
    const cut = computeSurfaceCut(session, session.snapshotEvents(), 2)
    expect(cut).not.toBeNull()
    const seq = appendRewindCut(session, cut!, T0 + 3)
    const event = session.snapshotEvents().at(-1)
    expect(event?.seq).toBe(seq)
    expect(event?.type).toBe('developer/message')
    expect(event?.surfaceOp).toEqual({ op: 'replace', startSeq: 4, endSeq: 4 })
    expect(event?.sourceEventSeqs).toEqual([4])
    if (event?.type !== 'developer/message') throw new Error('expected a developer message')
    expect(event.data.message.source).toMatchObject({ kind: 'rewind-cut', turn: 2, at: T0 + 3 })
    expect(session.surface.nodes).toEqual([1, seq])
    expect(session.deriveMessages().map(message => message.role)).toEqual(['user'])
  })

  it('supports rewinding to the first turn after a later rewind', () => {
    const session = makeSession(twoTurns())
    const later = computeSurfaceCut(session, session.snapshotEvents(), 2)
    appendRewindCut(session, later!, T0 + 3)
    const first = computeSurfaceCut(session, session.snapshotEvents(), 1)
    expect(first?.startSeq).toBe(1)
    appendRewindCut(session, first!, T0)
    expect(session.surface.nodes).toHaveLength(1)
    expect(session.deriveMessages()).toEqual([])
  })
})

describe('compactionOpen', () => {
  it('detects an unmatched start and ignores closed brackets', () => {
    const start = { type: 'compaction/start' } as unknown as SessionEvent
    const end = { type: 'compaction/end' } as unknown as SessionEvent
    expect(compactionOpen([start])).toBe(true)
    expect(compactionOpen([start, end])).toBe(false)
    expect(compactionOpen([start, end, start])).toBe(true)
    expect(compactionOpen([end, start, end])).toBe(false)
  })
})
