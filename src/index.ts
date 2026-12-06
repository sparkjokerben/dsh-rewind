/**
 * rewind: per-turn Git working-tree checkpoints and in-place conversation
 * rewind for one session.
 * @module @gooftoken/dsh-rewind
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { runRewindCommand, type RewindCommandDeps } from './command.js'
import type { LlmLike, TokenMeterLike } from './compaction.js'
import { DEFAULT_CONFIG, type Config as ConfigShape } from './config.js'
import { GitProvider } from './git/provider.js'
import { WorkspaceResolver } from './git/workspace.js'
import { SnapshotRecorder } from './recorder.js'
import { CheckpointStore } from './store.js'
import type { LoggerLike } from './types.js'

export { Config } from './config.js'

/** Stable Loader identity. */
export const name = 'rewind'

/** Services the plugin composes with. */
export const inject = ['commands', 'sessionQuery', 'workingDirectory', 'subprocess']

/** Reject invalid numeric bounds loudly at activation. */
function validate(config: ConfigShape): void {
  for (const [field, value] of [
    ['timeoutMs', config.timeoutMs],
    ['outputMaxBytes', config.outputMaxBytes],
    ['maxPathsPerRestore', config.maxPathsPerRestore],
    ['retentionDays', config.retentionDays],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`rewind requires a positive integer ${field}`)
    }
  }
  if (config.storageDir.trim() === '') throw new Error('rewind requires a non-empty storageDir')
}

/**
 * Register `/rewind`, the checkpoint recorder, and the Git runtime.
 * @param ctx - plugin context with commands, session query, working directory, and subprocess.
 * @param config - plugin configuration; defaults apply when omitted.
 */
export function apply(ctx: Context, config: ConfigShape = DEFAULT_CONFIG): void {
  if (!(config?.enabled ?? DEFAULT_CONFIG.enabled)) return
  validate(config)
  const logger: LoggerLike = {
    info: message => { ctx.logger.info(message) },
    warn: message => { ctx.logger.warn(message) },
  }
  const lifetime = new AbortController()
  const store = new CheckpointStore(config.storageDir, config.retentionDays, logger)
  const provider = new GitProvider(
    ctx.subprocess,
    lifetime.signal,
    { timeoutMs: config.timeoutMs, outputMaxBytes: config.outputMaxBytes },
    logger,
  )
  const workspaces = new WorkspaceResolver(config.storageDir, () => provider.get())
  const recorder = new SnapshotRecorder({
    store,
    workspaces,
    git: () => provider.get(),
    workingDirectory: ctx.workingDirectory,
    logger,
    lifetime: lifetime.signal,
  })
  const deps: RewindCommandDeps = {
    config,
    store,
    workspaces,
    git: () => provider.get(),
    llm: () => ctx.get('llm') as LlmLike | undefined,
    tokenMeter: () => ctx.get('tokenMeter') as TokenMeterLike | undefined,
    observe: async (sessionId) => {
      const observation = await ctx.sessionQuery.observeSession(sessionId as SessionId, { projectionMode: 'none' })
      return {
        events: observation.events,
        dispose: () => { (observation as unknown as { [Symbol.dispose]?: () => void })[Symbol.dispose]?.() },
      }
    },
    logger,
  }

  ctx.effect(() => ctx.commands.register({
    name: 'rewind',
    description: 'Rewind files and conversation to an earlier turn.',
    handler: invocation => runRewindCommand(deps, invocation),
  }), 'rewind command')

  ctx.on('session/event', (session, event) => { recorder.observe(session, event) })
  ctx.on('session/disposed', (session) => { recorder.forget(session) })
  ctx.on('tools/pre-execute', async (execution, next) => {
    await recorder.settleFor(execution)
    return next()
  })

  ctx.effect(() => async () => {
    lifetime.abort()
    await recorder.dispose()
  }, 'rewind lifetime')

  void store.prune().catch((error: unknown) => {
    logger.warn(`rewind: could not prune old checkpoints: ${error instanceof Error ? error.message : String(error)}`)
  })
}
