/** Shared vocabulary: checkpoints, Git diffs, and the local logger seam. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-llm/message'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    /** The empty developer cut that truncates a rewound model surface. */
    'rewind-cut': { kind: 'rewind-cut'; turn: number; at?: number; cut?: number }
    /** The empty developer cut that restores a rewound surface. */
    'rewind-undo': { kind: 'rewind-undo'; turn: number; at?: number; cut?: number }
  }
}

/** Minimal logging face used instead of a Cordis context in pure modules. */
export interface LoggerLike {
  info(message: string): void
  warn(message: string): void
}

/** A stable, rewind-specific error with a machine-readable code. */
export class RewindError extends Error {
  /** Stable failure identity used by command result copy. */
  readonly code: RewindErrorCode

  /**
   * @param code - stable failure identity.
   * @param message - user-facing reason.
   */
  constructor(code: RewindErrorCode, message: string) {
    super(message)
    this.name = 'RewindError'
    this.code = code
  }
}

/** Closed set of expected rewind failures. */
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

/** Whether one checkpoint can restore files and whether anything differs now. */
export type FileCheckpointState = 'changed' | 'none' | 'missing' | 'unavailable' | 'unknown'

/** One turn-start checkpoint. */
export interface Checkpoint {
  /** Host-assigned turn number from `turn/start`. */
  turn: number
  /** Unix epoch milliseconds of the `turn/start` event. */
  at: number
  /** Session working directory when the turn opened. */
  cwd: string
  /** Repository top-level directory the tree covers. */
  repoRoot: string
  /** Directory name under `<storageDir>/workspaces` holding the objects. */
  workspaceKey: string
  /** Git tree object id of the work tree at turn start; empty when incomplete. */
  beforeTree: string
  /** Whether the baseline completed and can be restored. */
  complete: boolean
  /** Why an incomplete baseline was abandoned. */
  reason?: string
}

/** File half of one undoable rewind. */
export interface UndoFiles {
  /** Repository top-level directory the two trees belong to. */
  repoRoot: string
  /** Work tree snapshot taken before the rewind; the restore target. */
  tree: string
  /** Work tree the rewind left behind; undo refuses when it no longer matches. */
  afterTree: string
}

/** Conversation half of one undoable rewind. */
export interface UndoConversation {
  /** Surface nodes the rewind shadowed, in surface order. */
  shadowed: number[]
  /** Seq of the rewind's surface head, the first node undo replaces. */
  head: number
  /** Hash of the complete surface the rewind left behind. */
  surfaceHash: string
}

/** The last applied rewind, restorable by `/rewind undo`. */
export interface UndoRecord {
  /** Host-assigned turn the rewind returned to; used for display. */
  turn: number
  /** Unix epoch milliseconds when the rewind was applied. */
  at: number
  /** Present when the rewind restored files. */
  files?: UndoFiles
  /** Present when the rewind changed the conversation. */
  conversation?: UndoConversation
}

/** Durable per-session checkpoint index. */
export interface SessionRecord {
  version: 1
  sessionId: string
  checkpoints: Checkpoint[]
  /** Last rewind applied to this session, when it is still undoable in principle. */
  undo?: UndoRecord
}

/** One path difference between a checkpoint tree and the current work tree. */
export interface ChangedPath {
  /** `M`/`T` exist on both sides; `A` exists only now; `D` exists only in the checkpoint. */
  status: 'M' | 'T' | 'A' | 'D'
  /** Slash-separated path relative to the repository root. */
  path: string
}

/** Facts folded from one turn's session events. */
export interface TurnFacts {
  /** Host-assigned turn number. */
  turn: number
  /** Seq of the `turn/start` event. */
  startSeq: number
  /** Unix epoch milliseconds of the `turn/start` event. */
  at: number
  /** Bounded first human prompt preview; empty until a human prompt lands. */
  prompt: string
  /** Whether the turn recorded `turn/end`. */
  ended: boolean
}

/** One observed session snapshot used by the command without holding a Session reference. */
export interface EventsObservation {
  events: readonly SessionEvent[]
  dispose(): void
}
