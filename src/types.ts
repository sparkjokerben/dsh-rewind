import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-llm/message'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'rewind-cut': { kind: 'rewind-cut'; turn: number; at?: number; cut?: number }
    'rewind-undo': { kind: 'rewind-undo'; turn: number; at?: number; cut?: number }
  }
}

export interface LoggerLike {
  info(message: string): void
  warn(message: string): void
}

export class RewindError extends Error {
  readonly code: RewindErrorCode

  constructor(code: RewindErrorCode, message: string) {
    super(message)
    this.name = 'RewindError'
    this.code = code
  }
}

export type RewindErrorCode =
  | 'busy'
  | 'subagent'
  | 'no-turn'
  | 'no-checkpoint'
  | 'no-git'
  | 'no-repository'
  | 'too-many-paths'
  | 'restore-failed'
  | 'conversation-unavailable'
  | 'already-rewound'
  | 'compacted'
  | 'no-range'
  | 'no-undo'
  | 'undo-stale'
  | 'cancelled'
  | 'compaction-unavailable'
  | 'compaction-busy'
  | 'compaction-changed'
  | 'compaction-failed'

export type FileCheckpointState = 'changed' | 'none' | 'missing' | 'unavailable' | 'unknown'

export interface Checkpoint {
  turn: number
  at: number
  cwd: string
  repoRoot: string
  workspaceKey: string
  beforeTree: string
  complete: boolean
  reason?: string
}

export interface UndoFiles {
  repoRoot: string
  tree: string
  afterTree: string
}

export interface UndoConversation {
  shadowed: number[]
  head: number
  surfaceHash: string
}

export interface UndoRecord {
  turn: number
  at: number
  files?: UndoFiles
  conversation?: UndoConversation
}

export interface SessionRecord {
  version: 1
  sessionId: string
  checkpoints: Checkpoint[]
  undo?: UndoRecord
}

export interface ChangedPath {
  status: 'M' | 'T' | 'A' | 'D'
  path: string
}

export interface TurnFacts {
  turn: number
  startSeq: number
  at: number
  prompt: string
  ended: boolean
}

export interface EventsObservation {
  events: readonly SessionEvent[]
  dispose(): void
}
