import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { LoggerLike } from '../types.js'
import { resolveGit, SubprocessGit, type Git } from './runner.js'

export class GitProvider {
  private runtime: Promise<Git | null> | undefined
  private warned = false

  constructor(
    private readonly subprocess: SubprocessRuntime,
    private readonly signal: AbortSignal,
    private readonly limits: { timeoutMs: number; outputMaxBytes: number },
    private readonly logger: LoggerLike,
  ) {}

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
