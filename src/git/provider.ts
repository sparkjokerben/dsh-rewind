/** Lazily resolve the Host subprocess runner into the Git face the store consumes. */
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { LoggerLike } from '../types.js'
import { resolveGit, SubprocessGit, type Git } from './runner.js'

/** One process-wide Git runtime, resolved on first use. */
export class GitProvider {
  private runtime: Promise<Git | null> | undefined
  private warned = false

  /**
   * @param subprocess - Host subprocess capability.
   * @param signal - plugin lifetime; aborts executable resolution.
   * @param limits - per-command timeout and stdout cap.
   * @param logger - warning sink.
   */
  constructor(
    private readonly subprocess: SubprocessRuntime,
    private readonly signal: AbortSignal,
    private readonly limits: { timeoutMs: number; outputMaxBytes: number },
    private readonly logger: LoggerLike,
  ) {}

  /** Resolve the git runtime, or null when the Host has no usable git. */
  get(): Promise<Git | null> {
    this.runtime ??= this.resolve()
    return this.runtime
  }

  private async resolve(): Promise<Git | null> {
    const executable = await resolveGit(this.subprocess, this.signal).catch(() => null)
    if (executable === null) {
      if (!this.warned) {
        this.warned = true
        this.logger.warn('rewind: git is unavailable; file checkpoints will not be recorded')
      }
      return null
    }
    return new SubprocessGit(this.subprocess, executable, this.limits)
  }
}
