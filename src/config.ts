import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import z from '@deepseek-ai/schemastery'

function resolveDshHome(): string {
  const configured = process.env.DSH_HOME?.trim()
  const base = configured !== undefined && configured.length > 0 ? configured : join(homedir(), '.dsh')
  return resolve(base.replace(/^~(?=$|[\\/])/, homedir()))
}

export const DEFAULT_STORAGE_DIR = join(resolveDshHome(), 'rewind')

export interface Config {
  enabled: boolean
  storageDir: string
  timeoutMs: number
  outputMaxBytes: number
  maxPathsPerRestore: number
  retentionDays: number
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().description('Register /rewind and snapshot turns.').default(true),
  storageDir: z.string().description('Directory for session indexes and private Git object stores.')
    .default(DEFAULT_STORAGE_DIR),
  timeoutMs: z.number().description('Milliseconds one git command may run.').default(30_000),
  outputMaxBytes: z.number().description('Bytes of git stdout retained per command.').default(8 * 1024 * 1024),
  maxPathsPerRestore: z.number().description('Maximum changed paths one file rewind may apply.').default(1_000),
  retentionDays: z.number().description('Days a session checkpoint index is retained.').default(30),
})

export const DEFAULT_CONFIG: Config = {
  enabled: true,
  storageDir: DEFAULT_STORAGE_DIR,
  timeoutMs: 30_000,
  outputMaxBytes: 8 * 1024 * 1024,
  maxPathsPerRestore: 1_000,
  retentionDays: 30,
}
