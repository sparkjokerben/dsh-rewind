/** Plugin wiring: command registration, listeners, and disposal. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { apply } from './index.js'
import { DEFAULT_CONFIG } from './config.js'
import { tempDir } from '../test/git-support.js'

/** Build one fake Cordis context capturing registrations. */
function makeHarness() {
  const commands: Array<{ name: string }> = []
  const listeners = new Map<string, Array<(first?: unknown, second?: unknown) => unknown>>()
  const disposers: Array<() => unknown> = []
  const effect = vi.fn((execute: () => unknown) => {
    const disposer = execute()
    if (typeof disposer === 'function') disposers.push(disposer as () => unknown)
    return disposer
  })
  const on = vi.fn((name: string, handler: (first?: unknown, second?: unknown) => unknown) => {
    const entries = listeners.get(name) ?? []
    entries.push(handler)
    listeners.set(name, entries)
    return () => {
      listeners.set(name, (listeners.get(name) ?? []).filter(entry => entry !== handler))
    }
  })
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }
  const ctx = {
    effect,
    on,
    logger,
    commands: {
      register: vi.fn((definition: { name: string }) => {
        commands.push(definition)
        return vi.fn()
      }),
    },
    sessionQuery: { observeSession: vi.fn() },
    workingDirectory: { get: vi.fn(() => '/work/demo') },
    subprocess: { resolveExecutable: vi.fn(async () => { throw new Error('no git') }) },
    get: vi.fn(),
  } as unknown as Context
  const fire = (name: string, first?: unknown, second?: unknown): unknown => {
    let result: unknown
    for (const handler of listeners.get(name) ?? []) result = handler(first, second)
    return result
  }
  return { ctx, commands, listeners, fire, disposers, effect, on, logger }
}

/** Fake session with a working directory. */
function makeSession(): Session {
  return { id: 'session-index', header: { cwd: '/work/demo' } } as unknown as Session
}

describe('apply', () => {
  it('registers /rewind and all three listeners', async () => {
    const storageDir = await tempDir('dsh-rewind-index-')
    const harness = makeHarness()
    apply(harness.ctx, { ...DEFAULT_CONFIG, storageDir })
    expect(harness.commands.map(command => command.name)).toEqual(['rewind'])
    expect(harness.listeners.has('session/event')).toBe(true)
    expect(harness.listeners.has('session/disposed')).toBe(true)
    expect(harness.listeners.has('tools/pre-execute')).toBe(true)
  })

  it('records an incomplete checkpoint when git is unavailable', async () => {
    const storageDir = await tempDir('dsh-rewind-index-')
    const harness = makeHarness()
    apply(harness.ctx, { ...DEFAULT_CONFIG, storageDir })
    const session = makeSession()
    harness.fire('session/event', session, { type: 'turn/start', data: { turn: 1 }, time: 1_700_000_000_000 } as unknown as SessionEvent)
    await vi.waitFor(async () => {
      const record = JSON.parse(await readFile(join(storageDir, 'sessions', 'session-index.json'), 'utf8')) as {
        checkpoints: Array<{ complete: boolean; reason?: string }>
      }
      expect(record.checkpoints[0]?.complete).toBe(false)
      expect(record.checkpoints[0]?.reason).toMatch(/git/)
    })
    harness.fire('session/disposed', session)
  })

  it('awaits the turn baseline before handing a tool to the next listener', async () => {
    const storageDir = await tempDir('dsh-rewind-index-')
    const harness = makeHarness()
    apply(harness.ctx, { ...DEFAULT_CONFIG, storageDir })
    const session = makeSession()
    harness.fire('session/event', session, { type: 'turn/start', data: { turn: 1 }, time: 1_700_000_000_000 } as unknown as SessionEvent)
    const next = vi.fn(async () => 'allowed')
    const result = await harness.fire('tools/pre-execute', { agent: { session } }, next)
    expect(result).toBe('allowed')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('disposes without throwing', async () => {
    const storageDir = await tempDir('dsh-rewind-index-')
    const harness = makeHarness()
    apply(harness.ctx, { ...DEFAULT_CONFIG, storageDir })
    const session = makeSession()
    harness.fire('session/event', session, { type: 'turn/start', data: { turn: 1 }, time: 1_700_000_000_000 } as unknown as SessionEvent)
    for (const disposer of harness.disposers) await disposer()
    expect(harness.disposers.length).toBeGreaterThan(0)
  })
})
