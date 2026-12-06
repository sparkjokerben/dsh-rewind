/** Plugin configuration and the local storage defaults. */
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import z from '@deepseek-ai/schemastery'

/**
 * Resolve the harness home the same way DSH does for user data: an explicit
 * `DSH_HOME`, else `~/.dsh`. An explicit configured home cannot be read from a
 * plugin, so `storageDir` stays overridable in the profile patch.
 * @returns absolute harness home.
 */
function resolveDshHome(): string {
  const configured = process.env.DSH_HOME?.trim()
  const base = configured !== undefined && configured.length > 0 ? configured : join(homedir(), '.dsh')
  return resolve(base.replace(/^~(?=$|[\\/])/, homedir()))
}

/** Default directory holding session checkpoint indexes and Git object stores. */
export const DEFAULT_STORAGE_DIR = join(resolveDshHome(), 'rewind')

/** Plugin configuration; every value is read once at activation. */
export interface Config {
  /** Register `/rewind` and snapshot turns at all. */
  enabled: boolean
  /** Directory for session indexes and private Git object stores. */
  storageDir: string
  /** Milliseconds one git command may run before it is terminated. */
  timeoutMs: number
  /** Bytes of stdout retained per git command. */
  outputMaxBytes: number
  /** Maximum changed paths one file rewind may apply. */
  maxPathsPerRestore: number
  /** Days a session checkpoint index is retained. */
  retentionDays: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().description('Register /rewind and snapshot turns.').default(true),
  storageDir: z.string().description('Directory for session indexes and private Git object stores.')
    .default(DEFAULT_STORAGE_DIR),
  timeoutMs: z.number().description('Milliseconds one git command may run.').default(30_000),
  outputMaxBytes: z.number().description('Bytes of git stdout retained per command.').default(8 * 1024 * 1024),
  maxPathsPerRestore: z.number().description('Maximum changed paths one file rewind may apply.').default(1_000),
  retentionDays: z.number().description('Days a session checkpoint index is retained.').default(30),
})

/** Defaults used by a direct caller or a config-less Loader row. */
export const DEFAULT_CONFIG: Config = {
  enabled: true,
  storageDir: DEFAULT_STORAGE_DIR,
  timeoutMs: 30_000,
  outputMaxBytes: 8 * 1024 * 1024,
  maxPathsPerRestore: 1_000,
  retentionDays: 30,
}
