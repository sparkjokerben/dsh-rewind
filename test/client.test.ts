// @ts-nocheck -- the browser bundle is plain JavaScript; only its pure helpers are tested here.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let factory

beforeAll(async () => {
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) { factory = definition.factory },
    },
  }
  await import('../client.js')
})

afterAll(() => {
  delete globalThis.window
})

/** Minimal React surface the factory touches at definition time. */
const react = {
  createElement: () => null,
  useRef: () => ({ current: null }),
  useState: () => [null, () => {}],
  useEffect: () => undefined,
  useSyncExternalStore: () => ({ open: false, sessionId: null }),
}

/** Load the returned module definition with the fake React runtime. */
function loadModule() {
  const definition = factory(() => react)
  expect(definition.inject).toContain('slots')
  expect(definition.inject).toContain('remote')
  expect(definition.inject).toContain('remote.commands')
  return definition
}

describe('rewind client helpers', () => {
  it('normalizes outline rows to human-prompt turns, newest first', () => {
    const { normalizeTurns } = loadModule().__test
    expect(normalizeTurns([
      { turn: 1, seq: 0, prompt: 'first', response: 'r' },
      { turn: 2, seq: 3, prompt: '', response: 'r' },
      { turn: 3, seq: 6, prompt: 'third', response: 'r' },
      null,
    ])).toEqual([
      { turn: 3, seq: 6, prompt: 'third' },
      { turn: 1, seq: 0, prompt: 'first' },
    ])
    expect(normalizeTurns(undefined)).toEqual([])
  })

  it('filters turns already hidden by earlier rewinds', () => {
    const { rewindMarkers, hiddenByRewind } = loadModule().__test
    const marker = (turn, seq) => ({
      type: 'event',
      event: {
        type: 'user/message', seq, data: { id: 'm' + String(seq), content: [], source: { kind: 'rewind-checkpoint', turn } },
        surfaceOp: { op: 'replace', startSeq: 0, endSeq: seq - 1 },
      },
    })
    const markers = rewindMarkers([marker(2, 10), marker(3, 14)])
    expect(markers).toEqual([{ turn: 2, seq: 10 }, { turn: 3, seq: 14 }])
    expect(hiddenByRewind(2, 6, markers)).toBe(true)
    expect(hiddenByRewind(3, 12, markers)).toBe(true)
    expect(hiddenByRewind(1, 1, markers)).toBe(false)
    expect(hiddenByRewind(4, 15, markers)).toBe(false)
  })

  it('recognizes a double escape inside the window', () => {
    const { isDoubleEscape } = loadModule().__test
    expect(isDoubleEscape(0, 100)).toBe(false)
    expect(isDoubleEscape(100, 300)).toBe(true)
    expect(isDoubleEscape(100, 700)).toBe(false)
    expect(isDoubleEscape(100, 50)).toBe(false)
  })

  it('builds the apply command line for every mode', () => {
    const { commandLine } = loadModule().__test
    expect(commandLine(4, 'files+conversation')).toBe('/rewind apply 4 --files --conversation')
    expect(commandLine(4, 'files')).toBe('/rewind apply 4 --files')
    expect(commandLine(4, 'conversation')).toBe('/rewind apply 4 --conversation')
    expect(commandLine(4, 'compact-before')).toBe('/rewind apply 4 --compact-before')
    expect(commandLine(4, 'compact-after')).toBe('/rewind apply 4 --compact-after')
  })

  it('requires a selection, a mode, and no running apply', () => {
    const { canApply } = loadModule().__test
    expect(canApply({ turn: 2, mode: 'files+conversation', busy: false })).toBe(true)
    expect(canApply({ turn: 2, mode: null, busy: false })).toBe(false)
    expect(canApply({ turn: 2, mode: 'conversation', busy: true })).toBe(false)
    expect(canApply({ turn: null, mode: 'conversation', busy: false })).toBe(false)
    expect(canApply({ turn: 0, mode: 'files', busy: false })).toBe(true)
  })

  it('hides file modes when the turn has no restorable changes', () => {
    const { availableModes } = loadModule().__test
    expect(availableModes('changed', false)).toEqual([
      'files+conversation', 'conversation', 'files', 'compact-after', 'compact-before',
    ])
    expect(availableModes(undefined, false)).toEqual([
      'files+conversation', 'conversation', 'files', 'compact-after', 'compact-before',
    ])
    expect(availableModes('none', false)).toEqual(['conversation', 'compact-after', 'compact-before'])
    expect(availableModes('missing', true)).toEqual(['conversation', 'compact-after'])
    expect(availableModes('unavailable', true)).toEqual(['conversation', 'compact-after'])
    expect(availableModes('changed', false, true)).toEqual(['files+conversation', 'conversation', 'files'])
    expect(availableModes(undefined, true, true)).toEqual(['files+conversation', 'conversation', 'files'])
    expect(availableModes('none', false, true)).toEqual(['conversation'])
    expect(availableModes('missing', false, true)).toEqual(['conversation'])
  })

  it('measures "compact before" from the oldest turn still on the surface', () => {
    const { oldestSurfaceTurn } = loadModule().__test
    const rows = [{ turn: 4 }, { turn: 3 }, { turn: 2 }, { turn: 1 }]
    expect(oldestSurfaceTurn(rows, new Set([1, 2, 3]), 4)).toBe(true)
    expect(oldestSurfaceTurn(rows, new Set([1, 2]), 4)).toBe(false)
    expect(oldestSurfaceTurn(rows, new Set([1, 2]), 3)).toBe(true)
    expect(oldestSurfaceTurn(rows, new Set(), 1)).toBe(true)
    expect(oldestSurfaceTurn(null, new Set(), 1)).toBe(false)
  })

  it('derives hidden ranges only from rewind markers', () => {
    const { rewindRanges } = loadModule().__test
    const entries = [
      { type: 'event', event: {
        type: 'user/message', seq: 10, data: { id: 'a', content: [], source: { kind: 'rewind-checkpoint', turn: 2 } },
        surfaceOp: { op: 'replace', startSeq: 2, endSeq: 9 },
      } },
      { type: 'event', event: {
        type: 'user/message', seq: 20, data: { id: 'b', content: [], source: { kind: 'compact-checkpoint' } },
        surfaceOp: { op: 'replace', startSeq: 11, endSeq: 19 },
      } },
      { type: 'event', event: { type: 'user/message', seq: 21, data: { id: 'c', content: [] } } },
    ]
    expect(rewindRanges(entries)).toEqual([{ start: 2, end: 9, kind: 'surface' }])
  })

  it('extends a hidden range back to its turn start', () => {
    const { rewindRanges } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'turn/start', seq: 1, data: { turn: 2 } } },
      { type: 'event', event: {
        type: 'user/message', seq: 3, data: { id: 'm', content: [], source: { kind: 'rewind-checkpoint', turn: 2 } },
        surfaceOp: { op: 'replace', startSeq: 3, endSeq: 8 },
      } },
      { type: 'event', event: { type: 'turn/start', seq: 20, data: { turn: 3 } } },
      { type: 'event', event: {
        type: 'user/message', seq: 22, data: { id: 'n', content: [], source: { kind: 'rewind-checkpoint', turn: 3 } },
        surfaceOp: { op: 'replace', startSeq: 22, endSeq: 30 },
      } },
    ]
    expect(rewindRanges(entries)).toEqual([{ start: 1, end: 8, kind: 'surface' }, { start: 20, end: 30, kind: 'surface' }])
  })

  it('hides apply command rows on success and error but keeps dry runs', () => {
    const { rewindRanges } = loadModule().__test
    const pair = (id, kind, args) => ([
      { type: 'event', event: { type: 'command/run', seq: 5, data: { commandId: id, name: 'rewind', args } } },
      { type: 'event', event: { type: 'command/done', seq: 7, data: { commandId: id, kind, text: 'No file checkpoint was recorded for turn 2.' } } },
    ])
    expect(rewindRanges(pair('a', 'success', 'apply 2 --files'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
    expect(rewindRanges(pair('b', 'error', 'apply 2'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
    expect(rewindRanges(pair('c', 'success', 'apply 2 --dry-run'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
    expect(rewindRanges(pair('d', 'success', 'list'))).toEqual([])
    expect(rewindRanges(pair('e', 'success', 'list --json'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
    // Compaction result text and raw JSON never belong in the transcript.
    expect(rewindRanges(pair('f', 'success', 'apply 2 --compact-before'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
    expect(rewindRanges(pair('g', 'error', 'apply 2 --compact-after'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
    expect(rewindRanges(pair('h', 'success', 'apply 2 --compact-after --json'))).toEqual([{ start: 5, end: 7, kind: 'command' }])
  })

  /** One plugin compaction: target turn start, command pair, summary, checkpoint. */
  const compactionEntries = ({ direction = 'after', withCommand = true } = {}) => [
    { type: 'event', event: { type: 'turn/start', seq: 40, data: { turn: 3 } } },
    ...withCommand ? [
      { type: 'event', event: { type: 'command/run', seq: 50, data: { commandId: 'c', name: 'rewind', args: ` apply 3 --compact-${direction}` } } },
    ] : [],
    { type: 'event', event: { type: 'compaction/start', seq: 52, data: { compactionId: 'k', sourceCommandId: 'c', turn: null } } },
    { type: 'event', event: {
      type: 'compaction/summary', seq: 53,
      data: {
        compactionId: 'k', sourceCommandId: 'c', summary: [{ type: 'text', text: 'condensed' }],
        shadowedSeqs: [1, 2, 3], shadowedTokenCount: 99,
      },
    } },
    { type: 'event', event: {
      type: 'user/message', seq: 54, time: 1234,
      data: { id: 'x', content: [], source: { kind: 'compact-checkpoint', compactionId: 'k' } },
      surfaceOp: { op: 'replace', startSeq: 41, endSeq: 53 },
    } },
    ...withCommand ? [
      { type: 'event', event: { type: 'command/done', seq: 55, data: { commandId: 'c', kind: 'success', text: 'Compacted 3 item(s).' } } },
    ] : [],
  ]

  it('reads a plugin compaction and where its marker belongs', () => {
    const { compactionRecords } = loadModule().__test
    expect(compactionRecords(compactionEntries())).toEqual([{
      compactionId: 'k',
      checkpointSeq: 54,
      time: 1234,
      turn: 3,
      direction: 'after',
      anchorSeq: 40,
      hideFrom: 40,
      summary: 'condensed',
      summaryEventSeq: 53,
      itemCount: 3,
      tokenCount: 99,
    }])
    expect(compactionRecords(compactionEntries({ direction: 'before' }))[0].hideFrom).toBeUndefined()
    // A native compaction has no `/rewind apply` run; it keeps its own placement.
    expect(compactionRecords(compactionEntries({ withCommand: false }))).toEqual([])
  })

  it('rewinds the visible tail only for a "compact after"', () => {
    const { rewindRanges } = loadModule().__test
    expect(rewindRanges(compactionEntries({ direction: 'after' }))).toEqual([
      { start: 50, end: 55, kind: 'command' },
      { start: 40, end: 53, kind: 'surface' },
    ])
    expect(rewindRanges(compactionEntries({ direction: 'before' }))).toEqual([
      { start: 50, end: 55, kind: 'command' },
    ])
  })

  it('renders the native compaction marker at the compacted boundary', () => {
    const { compactionRecords, compactionNodeDefinitionOf } = loadModule().__test
    const entries = compactionEntries()
    const checkpoint = entries.find(entry => entry.event.seq === 54).event
    const records = compactionRecords(entries)
    const hidden = {
      eventSessions: new WeakMap([[checkpoint, 'session']]),
      rangesBySession: new Map([['session', []]]),
      compactions: new Map([['session', new Map([[54, records[0]]])]]),
    }
    const definition = compactionNodeDefinitionOf(hidden)
    expect(definition.match(checkpoint)).toEqual({ id: 'k', role: 'start', exclusive: true })
    expect(definition.match({ type: 'user/message', seq: 99, data: { source: { kind: 'compact-checkpoint' } } })).toBeNull()
    const node = definition.buildViewNode({
      key: 'conversation:chat:k', id: 'k', matches: [{ event: checkpoint }], start: { event: checkpoint }, state: records[0],
    })
    expect(node).toMatchObject({
      kind: 'compaction',
      anchorSeq: 40,
      location: { kind: 'session' },
      visibility: 'visible',
      data: {
        kind: 'compaction', seq: 54, time: 1234, summary: 'condensed',
        summaryEventSeq: 53, shadowedItemCount: 3, shadowedTokenCount: 99,
      },
    })
    // A later rewind already hid the checkpoint; suppression keeps it hidden.
    hidden.rangesBySession.set('session', [{ start: 40, end: 80, kind: 'surface' }])
    expect(definition.match(checkpoint)).toBeNull()
  })

  it('reports completed rewinds for the transient toast', () => {
    const { completedRewinds } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'command/run', seq: 5, data: { commandId: 'a', name: 'rewind', args: 'apply 2 --files --conversation' } } },
      { type: 'event', event: {
        type: 'user/message', seq: 6, data: { id: 'm', content: [], source: { kind: 'rewind-checkpoint', turn: 2 } },
        surfaceOp: { op: 'replace', startSeq: 2, endSeq: 5 },
      } },
      { type: 'event', event: { type: 'command/done', seq: 7, data: { commandId: 'a', kind: 'success' } } },
      { type: 'event', event: { type: 'command/run', seq: 8, data: { commandId: 'b', name: 'rewind', args: 'apply 3 --files' } } },
      { type: 'event', event: { type: 'command/done', seq: 9, data: { commandId: 'b', kind: 'success' } } },
    ]
    expect(completedRewinds(entries)).toEqual([
      { commandId: 'a', turn: 2, mode: 'files+conversation', conversation: true, ok: true, text: '' },
      { commandId: 'b', turn: 3, mode: 'files', conversation: false, ok: true, text: '' },
    ])
  })

  it('reports a fallback cut as a conversation rewind', () => {
    const { completedRewinds } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'command/run', seq: 5, data: { commandId: 'a', name: 'rewind', args: 'apply 2 --conversation' } } },
      { type: 'event', event: {
        type: 'developer/message', seq: 6,
        data: {
          turn: 2, step: 0,
          message: {
            id: 'rewind-replay-cut-1', role: 'developer', content: [],
            source: { kind: 'rewind-cut', turn: 2, cut: 3 },
          },
        },
        surfaceOp: { op: 'replace', startSeq: 3, endSeq: 5 },
      } },
      { type: 'event', event: { type: 'command/done', seq: 7, data: { commandId: 'a', kind: 'success' } } },
    ]
    expect(completedRewinds(entries)).toEqual([
      { commandId: 'a', turn: 2, mode: 'conversation', conversation: true, ok: true, text: '' },
    ])
  })

  it('reports a compaction command with its summary counts', () => {
    const { completedRewinds } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'command/run', seq: 5, data: { commandId: 'a', name: 'rewind', args: 'apply 2 --compact-before' } } },
      { type: 'event', event: {
        type: 'compaction/summary', seq: 6,
        data: { shadowedSeqs: [1, 2, 3], shadowedTokenCount: 120 },
      } },
      { type: 'event', event: { type: 'command/done', seq: 9, data: { commandId: 'a', kind: 'success' } } },
    ]
    expect(completedRewinds(entries)).toEqual([{
      commandId: 'a', turn: 2, mode: 'compact-before', ok: true, text: '', items: 3, tokens: 120,
    }])
  })

  it('keeps compaction-shadowed history visible in the transcript', () => {
    const { rewindRanges } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'turn/start', seq: 1, data: { turn: 2 } } },
      { type: 'event', event: { type: 'user/message', seq: 2, data: { id: 'p', content: [], source: { kind: 'user' } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 3, data: {} } },
      { type: 'event', event: {
        type: 'compaction/summary', seq: 4,
        data: { shadowedSeqs: [2, 3], shadowedTokenCount: 40 },
      } },
      { type: 'event', event: {
        type: 'user/message', seq: 5, data: { id: 'c', content: [], source: { kind: 'compact-checkpoint' } },
        surfaceOp: { op: 'replace', startSeq: 2, endSeq: 3 },
      } },
    ]
    // Compaction only rewrites the model surface; the browser transcript keeps
    // the shadowed messages above the native marker.
    expect(rewindRanges(entries)).toEqual([])
  })

  it('hides the fallback cut node through its source', () => {
    const { rewindMarkers, rewindRanges, suppressionDefinitionOf } = loadModule().__test
    const cut = { type: 'event', event: {
      type: 'developer/message', seq: 20,
      data: {
        turn: 3, step: 0,
        message: {
          id: 'rewind-replay-cut-1', role: 'developer', content: [],
          source: { kind: 'rewind-cut', turn: 3, cut: 10 },
        },
      },
      surfaceOp: { op: 'replace', startSeq: 11, endSeq: 19 },
    } }
    const entries = [cut]
    expect(rewindMarkers(entries)).toEqual([{ turn: 3, seq: 20, cut: 10 }])
    expect(rewindRanges(entries)).toEqual([{ start: 10, end: 20, kind: 'surface' }])
    const hidden = {
      eventSessions: new WeakMap(),
      rangesBySession: new Map([['s1', []]]),
    }
    hidden.eventSessions.set(cut.event, 's1')
    expect(suppressionDefinitionOf(hidden).match(cut.event))
      .toEqual({ id: 'rewind-replay:20', role: 'start', exclusive: true })
  })

  it('hides the replay tail through the first rebuilt message', () => {
    const { rewindMarkers, rewindRanges, suppressionDefinitionOf } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'turn/start', seq: 10, data: { turn: 3 } } },
      { type: 'event', event: { type: 'user/message', seq: 11, data: { id: 'a', content: [] } } },
      { type: 'event', event: { type: 'turn/end', seq: 12, data: { turn: 3 } } },
      { type: 'event', event: {
        type: 'user/message', seq: 20,
        data: {
          id: 'rewind-replay-11-a', content: [],
          source: { kind: 'rewind-replay', turn: 3, cut: 10 },
        },
        surfaceOp: { op: 'replace', startSeq: 11, endSeq: 19 },
      } },
      { type: 'event', event: {
        type: 'user/message', seq: 21,
        data: { id: 'rewind-replay-13-c', content: [], source: { kind: 'user' } },
        surfaceOp: 'append',
      } },
    ]
    expect(rewindMarkers(entries)).toEqual([{ turn: 3, seq: 20, cut: 10 }])
    expect(rewindRanges(entries)).toEqual([{ start: 10, end: 20, kind: 'surface' }])
    const hidden = {
      eventSessions: new WeakMap(),
      rangesBySession: new Map([['s1', []]]),
    }
    const copy = entries[4].event
    hidden.eventSessions.set(copy, 's1')
    expect(suppressionDefinitionOf(hidden).match(copy))
      .toEqual({ id: 'rewind-replay:21', role: 'start', exclusive: true })
  })

  it('keeps compaction markers visible inside a hidden command row', () => {
    const { suppressionDefinitionOf } = loadModule().__test
    const hidden = {
      eventSessions: new WeakMap(),
      rangesBySession: new Map([['s1', [
        { start: 2, end: 9, kind: 'command' },
        { start: 20, end: 30, kind: 'surface' },
      ]]]),
    }
    const definition = suppressionDefinitionOf(hidden)
    const checkpoint = { type: 'user/message', seq: 5, data: { source: { kind: 'compact-checkpoint' } } }
    const lifecycle = { type: 'compaction/summary', seq: 6, data: {} }
    const hiddenCheckpoint = { type: 'user/message', seq: 25, data: { source: { kind: 'compact-checkpoint' } } }
    const ordinary = { type: 'assistant/message', seq: 7, data: {} }
    hidden.eventSessions.set(checkpoint, 's1')
    hidden.eventSessions.set(lifecycle, 's1')
    hidden.eventSessions.set(hiddenCheckpoint, 's1')
    hidden.eventSessions.set(ordinary, 's1')
    expect(definition.match(checkpoint)).toBeNull()
    expect(definition.match(lifecycle)).toBeNull()
    expect(definition.target).toBe('chat')
    expect(definition.match(ordinary)).toEqual({ id: 'rewind-hidden:7', role: 'start', exclusive: true })
    expect(definition.match(hiddenCheckpoint)).toEqual({ id: 'rewind-hidden:25', role: 'start', exclusive: true })
    const trajectory = suppressionDefinitionOf(hidden, 'trajectory')
    expect(trajectory.target).toBe('trajectory')
    expect(trajectory.match(ordinary)).toEqual({ id: 'rewind-hidden:7', role: 'start', exclusive: true })
  })

  it('parses the internal JSON turn list', () => {
    const { parseTurnList } = loadModule().__test
    const rows = [{ turn: 2, files: 'changed' }, { turn: 1, files: 'none' }]
    const undo = { turn: 2, files: false, conversation: true, available: true }
    expect(parseTurnList({
      ok: true,
      value: { result: { kind: 'success', text: JSON.stringify({ turns: rows, undo }) } },
    })).toEqual({ turns: rows, undo })
    expect(parseTurnList({
      ok: true,
      value: { result: { kind: 'success', text: JSON.stringify({ turns: rows }) } },
    })).toEqual({ turns: rows, undo: undefined })
    expect(parseTurnList({ ok: false })).toBeNull()
    expect(parseTurnList({ ok: true, value: { result: { kind: 'error', text: 'x' } } })).toBeNull()
    expect(parseTurnList({ ok: true, value: { result: { kind: 'success', text: 'not json' } } })).toBeNull()
  })

  it('cancels the last rewind marker when an undo is appended', () => {
    const { rewindMarkers, markerRanges, hiddenByRewind, internalTurnNumbers } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'turn/start', seq: 0, data: { turn: 1 } } },
      { type: 'event', event: { type: 'user/message', seq: 3, data: { id: 'm', content: [], source: { kind: 'user' } } } },
      { type: 'event', event: { type: 'turn/start', seq: 10, data: { turn: 2, rewindReplay: true } } },
      { type: 'event', event: { type: 'step/start', seq: 11, data: { turn: 2, step: 1 } } },
      { type: 'event', event: {
        type: 'user/message', seq: 12,
        data: { id: 'head', content: [], source: { kind: 'rewind-replay', turn: 2, cut: 3 } },
        surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 },
      } },
      { type: 'event', event: { type: 'step/end', seq: 13, data: { turn: 2, step: 1 } } },
      { type: 'event', event: { type: 'turn/end', seq: 14, data: { turn: 2, reason: { kind: 'completed' } } } },
      { type: 'event', event: {
        type: 'developer/message', seq: 17,
        data: { turn: 3, step: 1, message: { id: 'rewind-replay-cut-x', role: 'developer', content: [], source: { kind: 'rewind-undo', turn: 2, cut: 3 } } },
        surfaceOp: { op: 'replace', startSeq: 12, endSeq: 14 },
      } },
    ]
    const markers = rewindMarkers(entries)
    expect(markers).toEqual([])
    expect(hiddenByRewind(2, 3, markers)).toBe(false)
    expect(internalTurnNumbers(entries)).toEqual(new Set([2]))
    expect(markerRanges(entries)).toEqual([{ start: 10, end: 17, kind: 'surface' }])
  })

  it('hides settled undo command rows and reports the undo toast', () => {
    const { rewindRanges, completedRewinds } = loadModule().__test
    const text = JSON.stringify({ undo: true, turn: 2, conversation: { replayed: 1, replaced: 1 } })
    const entries = [
      { type: 'event', event: { type: 'command/run', seq: 1, data: { name: 'rewind', args: 'undo --json', commandId: 'u1' } } },
      { type: 'event', event: { type: 'command/done', seq: 2, data: { commandId: 'u1', kind: 'success', text } } },
    ]
    expect(rewindRanges(entries)).toEqual([{ start: 1, end: 2, kind: 'command' }])
    expect(completedRewinds(entries)).toEqual([{
      commandId: 'u1', kind: 'undo', ok: true, text, turn: 2, files: false, conversation: true,
    }])
  })

  it('covers the closing turn events of every hidden turn', () => {
    const { markerRanges } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'turn/start', seq: 1, data: { turn: 2 } } },
      { type: 'event', event: { type: 'user/message', seq: 3, data: { id: 'm', content: [] } } },
      { type: 'event', event: { type: 'turn/end', seq: 8, data: { turn: 2 } } },
      { type: 'event', event: { type: 'turn/start', seq: 10, data: { turn: 3 } } },
      { type: 'event', event: { type: 'turn/end', seq: 15, data: { turn: 3 } } },
      { type: 'event', event: {
        type: 'user/message', seq: 17, data: { id: 'marker', content: [], source: { kind: 'rewind-checkpoint', turn: 2 } },
        surfaceOp: { op: 'replace', startSeq: 3, endSeq: 6 },
      } },
    ]
    expect(markerRanges(entries)).toEqual([{ start: 1, end: 15, kind: 'surface' }])
  })

  it('extends past a target turn start that is outside the loaded window', () => {
    const { markerRanges } = loadModule().__test
    const entries = [
      { type: 'event', event: { type: 'turn/start', seq: 1179, data: { turn: 8 } } },
      { type: 'event', event: { type: 'turn/end', seq: 1190, data: { turn: 8 } } },
      { type: 'event', event: {
        type: 'user/message', seq: 1192, data: { id: 'm', content: [], source: { kind: 'rewind-checkpoint', turn: 7 } },
        surfaceOp: { op: 'replace', startSeq: 1182, endSeq: 1188 },
      } },
    ]
    expect(markerRanges(entries)).toEqual([{ start: 1179, end: 1190, kind: 'surface' }])
  })

  it('tests hidden membership inclusively and ignores question replies', () => {
    const { insideRanges, isQuestionReply } = loadModule().__test
    const ranges = [{ start: 2, end: 9 }]
    expect(insideRanges(ranges, 2)).toBe(true)
    expect(insideRanges(ranges, 9)).toBe(true)
    expect(insideRanges(ranges, 10)).toBe(false)
    expect(insideRanges(ranges, 1)).toBe(false)
    expect(isQuestionReply({ type: 'user/message', data: { source: { kind: 'user-question-reply' } } })).toBe(true)
    expect(isQuestionReply({ type: 'user/message', data: { source: { kind: 'user' } } })).toBe(false)
  })

  it('claims only mapped events inside a hidden range', () => {
    const { suppressionDefinitionOf } = loadModule().__test
    const hidden = { eventSessions: new WeakMap(), rangesBySession: new Map([['s1', [{ start: 2, end: 9 }]]]) }
    const definition = suppressionDefinitionOf(hidden)
    const inside = { type: 'assistant/message', seq: 5, data: {} }
    const outside = { type: 'assistant/message', seq: 10, data: {} }
    hidden.eventSessions.set(inside, 's1')
    hidden.eventSessions.set(outside, 's1')
    expect(definition.match(inside)).toEqual({ id: 'rewind-hidden:5', role: 'start', exclusive: true })
    expect(definition.match(outside)).toBeNull()
    expect(definition.match({ type: 'assistant/message', seq: 5, data: {} })).toBeNull()
  })

  it('interprets command executions', () => {
    const { interpretExecution } = loadModule().__test
    expect(interpretExecution({ result: { kind: 'error', text: 'busy' } })).toEqual({ ok: false, message: 'busy' })
    expect(interpretExecution({ result: { kind: 'success', text: 'Rewound to before turn 2.' } })).toEqual({ ok: true })
    expect(interpretExecution({ result: { kind: 'success' } })).toEqual({ ok: true })
    expect(interpretExecution(undefined)).toEqual({ ok: false, message: null })
  })

  it('keeps every modal hook above the closed-state return', () => {
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    const start = source.indexOf('function RewindModal')
    const end = source.indexOf('function suppressionDefinitionOf')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const body = source.slice(start, end)
    const guard = body.indexOf('if (!modal.open) return null')
    expect(guard).toBeGreaterThan(-1)
    // React counts hooks by call order: a hook after the early return runs
    // only while the modal is open and crashes the slot with error #310.
    expect(body.lastIndexOf('React.use')).toBeLessThan(guard)
  })

  it('publishes open and close transitions once', () => {
    const { createStore } = loadModule().__test
    const store = createStore()
    const seen = []
    const unsubscribe = store.subscribe(() => { seen.push(store.getSnapshot()) })
    store.open('session-1')
    store.close()
    unsubscribe()
    store.open('session-2')
    expect(seen).toEqual([
      { open: true, sessionId: 'session-1' },
      { open: false, sessionId: null },
    ])
  })

  it('interpolates placeholders', () => {
    const { format } = loadModule().__test
    expect(format('failed: {message}', { message: 'boom' })).toBe('failed: boom')
    expect(format('no {missing}', {})).toBe('no {missing}')
  })
})
