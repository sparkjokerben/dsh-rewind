/** Locate the repository enclosing one working directory and prepare its private object store. */
import { mkdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { canonicalPath, isInside, toPosix, workspaceKey } from '../paths.js'
import { assertGit, type Git } from './runner.js'

/** The repository enclosing a Session working directory and its private object store. */
export interface GitWorkspace {
  /** Repository top-level directory, the root every diff path is relative to. */
  root: string
  /** Absolute git directory holding the repository's own index. */
  gitDir: string
  /** Private directory holding this workspace's snapshot objects and scratch indexes. */
  scratch: string
  /** Environment routing object writes to {@link scratch} and object reads through the repository store. */
  env: Readonly<Record<string, string>>
  /** Work-tree paths a snapshot must skip: the private directory when it lies inside the work tree. */
  excludes: readonly string[]
}

/** Produce the private object-store directory for one canonical repository root. */
export type ScratchFor = (root: string) => Promise<string>

/**
 * Locate the repository enclosing `cwd`. The repository's own index, objects,
 * refs, and work tree stay untouched: writes go to the private object store,
 * and the repository's object store is attached read-only as an alternate.
 * @param git - command runner.
 * @param cwd - absolute working directory.
 * @param scratchFor - yields the private object-store directory for the located root.
 * @param signal - cancellation.
 * @param storageRoot - plugin storage root to exclude when it lies inside the work tree.
 * @returns the workspace, or null when the directory is outside any repository.
 */
export async function locateWorkspace(
  git: Git,
  cwd: string,
  scratchFor: ScratchFor,
  signal: AbortSignal,
  storageRoot?: string,
): Promise<GitWorkspace | null> {
  const found = await git.run(['rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-path', 'objects'], { cwd, signal })
  if (found.exitCode === 128 && /not a git repository/i.test(found.stderr)) return null
  const lines = assertGit(found, 'git rev-parse').stdout.split('\n').filter(line => line !== '')
  if (lines.length < 3) throw new Error('git rev-parse returned an unexpected shape')
  const [rootLine, gitDirLine, objectsLine] = lines as [string, string, string]
  const root = await canonicalPath(resolve(cwd, rootLine))
  const gitDir = resolve(cwd, gitDirLine)
  const repositoryObjects = resolve(cwd, objectsLine)
  const directory = await canonicalPath(await scratchFor(root))
  const objects = join(directory, 'objects')
  await mkdir(objects, { recursive: true, mode: 0o700 })
  const excluded = storageRoot !== undefined && isInside(root, storageRoot)
    ? storageRoot
    : isInside(root, directory) ? directory : undefined
  const excludes = excluded === undefined ? [] : [toPosix(relative(root, excluded))]
  return {
    root,
    gitDir,
    scratch: directory,
    env: { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: repositoryObjects },
    excludes,
  }
}

/** Workspace resolution shared by the turn recorder and the restore command. */
export class WorkspaceResolver {
  /**
   * @param storageDir - plugin storage root holding `workspaces/`.
   * @param git - lazy git runtime, or null when git is unavailable.
   */
  constructor(
    private readonly storageDir: string,
    private readonly git: () => Promise<Git | null>,
  ) {}

  /**
   * Resolve the workspace enclosing one working directory.
   * @param cwd - absolute session working directory.
   * @param signal - cancellation.
   * @returns the workspace, or null outside a repository.
   */
  async forCwd(cwd: string, signal: AbortSignal): Promise<GitWorkspace | null> {
    const git = await this.git()
    if (git === null) return null
    return locateWorkspace(git, cwd, root => this.scratchFor(root), signal, this.storageDir)
  }

  /**
   * Resolve one recorded repository root again at restore time.
   * @param root - recorded repository top-level directory.
   * @param signal - cancellation.
   * @returns the workspace, or null when the directory is no longer a repository.
   */
  async forRoot(root: string, signal: AbortSignal): Promise<GitWorkspace | null> {
    return this.forCwd(root, signal)
  }

  /** Private object-store directory for one canonical repository root. */
  private async scratchFor(root: string): Promise<string> {
    const directory = join(this.storageDir, 'workspaces', workspaceKey(root))
    await mkdir(directory, { recursive: true, mode: 0o700 })
    return directory
  }
}
