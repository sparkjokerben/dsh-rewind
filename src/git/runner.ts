import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

export interface GitResult {
  exitCode: number | null
  stdout: string
  stderr: string
  truncated: boolean
}

export interface GitOptions {
  cwd: string
  env?: Readonly<Record<string, string>>
  stdin?: string
  maxBytes?: number
  signal: AbortSignal
}

export interface Git {
  run(args: readonly string[], options: GitOptions): Promise<GitResult>
}

export function assertGit(result: GitResult, what: string): GitResult {
  if (result.exitCode !== 0) throw new Error(`${what} failed: ${result.stderr.trim()}`)
  return result
}

const TERMINATE_GRACE_MS = 2_000
const STDERR_TAIL_BYTES = 16 * 1024

export async function resolveGit(subprocess: SubprocessRuntime, signal: AbortSignal): Promise<string | null> {
  let executable: string
  try {
    executable = await subprocess.resolveExecutable('git', undefined, signal)
  } catch {
    return null
  }
  if (process.platform !== 'darwin' || executable !== '/usr/bin/git') return executable
  const probe = subprocess.spawn({
    argv: ['/usr/bin/xcode-select', '-p'], cwd: process.env.HOME ?? '/',
    stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } }, graceMs: 1_000, signal,
  })
  const outcome = await probe.done.catch(() => ({ exitCode: null }))
  return outcome.exitCode === 0 ? executable : null
}

export class SubprocessGit implements Git {
  constructor(
    private readonly subprocess: SubprocessRuntime,
    private readonly executable: string,
    private readonly limits: { timeoutMs: number; outputMaxBytes: number },
  ) {}

  async run(args: readonly string[], options: GitOptions): Promise<GitResult> {
    const timeout = AbortSignal.timeout(this.limits.timeoutMs)
    const signal = AbortSignal.any([options.signal, timeout])
    const handle = this.subprocess.spawn({
      argv: [this.executable, ...args],
      cwd: options.cwd,
      stdio: {
        stdin: options.stdin === undefined ? 'ignore' : { data: options.stdin },
        stdout: { maxBytes: options.maxBytes ?? this.limits.outputMaxBytes },
        stderr: { maxBytes: STDERR_TAIL_BYTES },
      },
      graceMs: TERMINATE_GRACE_MS,
      signal,
      env: { GIT_CONFIG_COUNT: '0', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...options.env },
    })
    const outcome = await handle.done
    if (signal.aborted) {
      throw new Error(`git ${args.join(' ')} ${timeout.aborted ? `timed out after ${this.limits.timeoutMs}ms` : 'was aborted'}`)
    }
    const stdout = handle.collected.stdout?.readFrom(0) ?? { text: '', lossy: false }
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    return { exitCode: outcome.exitCode, stdout: stdout.text, stderr, truncated: stdout.lossy }
  }
}
