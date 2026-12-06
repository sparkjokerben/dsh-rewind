/** Run git through the Host subprocess capability with a scrubbed environment. */
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

/** Settled git command facts; a nonzero exit is a result, not an exception. */
export interface GitResult {
  /** Process exit code, or null when terminated by a signal. */
  exitCode: number | null
  /** Collected stdout text. */
  stdout: string
  /** Collected stderr tail. */
  stderr: string
  /** True when stdout exceeded the per-command cap. */
  truncated: boolean
}

/** Facts one git invocation runs under. */
export interface GitOptions {
  /** Working directory of the command. */
  cwd: string
  /** Extra environment on top of the scrubbed baseline. */
  env?: Readonly<Record<string, string>>
  /** Bytes written to stdin, when the command reads it. */
  stdin?: string
  /** Per-command stdout cap replacing the runner default. */
  maxBytes?: number
  /** Caller cancellation. */
  signal: AbortSignal
}

/** The narrow git face the snapshot store depends on; tests provide a Node adapter. */
export interface Git {
  run(args: readonly string[], options: GitOptions): Promise<GitResult>
}

/** Reject a failed command with its stderr. */
export function assertGit(result: GitResult, what: string): GitResult {
  if (result.exitCode !== 0) throw new Error(`${what} failed: ${result.stderr.trim()}`)
  return result
}

/** Milliseconds a terminated git child gets to exit. */
const TERMINATE_GRACE_MS = 2_000
/** Retained stderr tail for diagnostics. */
const STDERR_TAIL_BYTES = 16 * 1024

/** Resolve the git executable once; the macOS developer-tools stub counts as absent. */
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

/** Git runner over the Host subprocess capability. */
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
      // Credential scrubbing removes ambient GIT_CONFIG_KEY_n entries; an
      // empty indexed config keeps user/global config out of every command.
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
