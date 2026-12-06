/**
 * Git working-tree snapshots through a private object store: capture a tree,
 * diff two trees, and restore selected paths without touching the repository's
 * own index, objects, refs, or work-tree history.
 */
import { copyFile, lstat, mkdir, mkdtemp, rm, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isInside } from '../paths.js'
import type { ChangedPath } from '../types.js'
import { assertGit, type Git } from './runner.js'
import type { GitWorkspace } from './workspace.js'

/** Paths per `checkout-index --stdin` invocation; keeps argv and stdin bounded. */
const RESTORE_CHUNK = 200

/** A path one restore could not apply. */
export interface RestoreFailure {
  /** Slash-separated repository-relative path. */
  path: string
  /** Why the path could not be restored. */
  reason: string
}

/** Whether a filesystem error names a missing path. */
function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
}

/**
 * Write the complete work tree, including untracked and modified files but not
 * ignored ones, as a tree object through a private index seeded from the
 * repository's index. New blobs and the tree land in the private object store.
 * @param git - command runner.
 * @param workspace - addressed repository with its private object store.
 * @param signal - cancellation.
 * @returns the tree object id.
 */
export async function snapshotTree(git: Git, workspace: GitWorkspace, signal: AbortSignal): Promise<string> {
  await mkdir(workspace.scratch, { recursive: true, mode: 0o700 })
  const scratch = await mkdtemp(join(workspace.scratch, 'index-'))
  try {
    const index = join(scratch, 'index')
    // A repository without an index yet (fresh `git init`) starts from scratch.
    await copyFile(join(workspace.gitDir, 'index'), index).catch((error: unknown) => {
      if (!isMissing(error)) throw error
    })
    const env = { ...workspace.env, GIT_INDEX_FILE: index }
    const pathspec = workspace.excludes.length === 0
      ? []
      : ['--', '.', ...workspace.excludes.map(path => `:(exclude)${path}`)]
    // `--ignore-errors` skips unreadable files and reports them through exit
    // code 1; the index is still complete enough to snapshot.
    const added = await git.run(['add', '--all', '--ignore-errors', ...pathspec], {
      cwd: workspace.root, env, signal,
    })
    if (added.exitCode !== 1) assertGit(added, `git add in ${workspace.root}`)
    const written = assertGit(await git.run(['write-tree'], { cwd: workspace.root, env, signal }), 'git write-tree')
    const tree = written.stdout.trim()
    if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new Error('git write-tree returned an unexpected object id')
    return tree
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * List the work-tree paths that differ between two snapshot trees without
 * rename detection, so both ends of a rename appear as a deletion and an add.
 * @param git - command runner.
 * @param workspace - addressed repository.
 * @param before - checkpoint tree id.
 * @param after - current tree id.
 * @param signal - cancellation.
 * @returns changed paths relative to the repository root.
 */
export async function changedPaths(
  git: Git,
  workspace: GitWorkspace,
  before: string,
  after: string,
  signal: AbortSignal,
): Promise<ChangedPath[]> {
  if (before === after) return []
  const result = assertGit(await git.run(['diff-tree', '-r', '-z', '--no-renames', '--name-status', before, after], {
    cwd: workspace.root, env: workspace.env, signal,
  }), 'git diff-tree')
  if (result.truncated) throw new Error('git diff-tree output exceeded the configured cap')
  const tokens = result.stdout.split('\0')
  const changes: ChangedPath[] = []
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const status = tokens[index] as string
    const path = tokens[index + 1] as string
    if (status === '' && path === '') break
    if (status === '' || path === '') throw new Error('git diff-tree returned an unexpected record')
    if (status !== 'M' && status !== 'T' && status !== 'A' && status !== 'D') {
      throw new Error(`git diff-tree returned unsupported status ${JSON.stringify(status)}`)
    }
    changes.push({ status, path })
  }
  return changes
}

/**
 * Work-tree paths one snapshot tree records as gitlinks (nested repositories
 * and submodules), whose contents snapshots never descend into.
 * @param git - command runner.
 * @param workspace - addressed repository.
 * @param tree - snapshot tree id.
 * @param maxBytes - stdout cap for the tree listing.
 * @param signal - cancellation.
 * @returns repo-relative gitlink paths.
 */
export async function gitlinkPaths(
  git: Git,
  workspace: GitWorkspace,
  tree: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Set<string>> {
  const result = assertGit(await git.run(['ls-tree', '-r', '-z', '--full-tree', tree], {
    cwd: workspace.root, env: workspace.env, maxBytes, signal,
  }), 'git ls-tree')
  if (result.truncated) throw new Error('git ls-tree output exceeded the configured cap')
  const links = new Set<string>()
  for (const record of result.stdout.split('\0')) {
    if (!record.startsWith('160000 ')) continue
    const tab = record.indexOf('\t')
    if (tab !== -1) links.add(record.slice(tab + 1))
  }
  return links
}

/**
 * Materialize selected paths from one snapshot tree into the work tree. File
 * modes, executable bits, and symbolic links follow the tree.
 * @param git - command runner.
 * @param workspace - addressed repository.
 * @param tree - tree whose entries are written.
 * @param paths - repo-relative paths to write.
 * @param signal - cancellation.
 * @returns per-path failures; an empty array means every path was written.
 */
export async function restoreTreePaths(
  git: Git,
  workspace: GitWorkspace,
  tree: string,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<RestoreFailure[]> {
  if (paths.length === 0) return []
  await mkdir(workspace.scratch, { recursive: true, mode: 0o700 })
  const scratch = await mkdtemp(join(workspace.scratch, 'restore-'))
  try {
    const index = join(scratch, 'index')
    const env = { ...workspace.env, GIT_INDEX_FILE: index }
    assertGit(await git.run(['read-tree', tree], { cwd: workspace.root, env, signal }), 'git read-tree')
    const checkoutEnv = { ...env, GIT_WORK_TREE: workspace.root, GIT_LITERAL_PATHSPECS: '1' }
    const failures: RestoreFailure[] = []
    for (let offset = 0; offset < paths.length; offset += RESTORE_CHUNK) {
      const chunk = paths.slice(offset, offset + RESTORE_CHUNK)
      const result = await git.run(['checkout-index', '-f', '-z', '--stdin'], {
        cwd: workspace.root, env: checkoutEnv, stdin: `${chunk.join('\0')}\0`, signal,
      })
      if (result.exitCode === 0) continue
      for (const path of chunk) {
        const single = await git.run(['checkout-index', '-f', '-z', '--stdin'], {
          cwd: workspace.root, env: checkoutEnv, stdin: `${path}\0`, signal,
        })
        if (single.exitCode !== 0) {
          failures.push({ path, reason: single.stderr.trim() || `git checkout-index exited ${String(single.exitCode)}` })
        }
      }
    }
    return failures
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * Remove work-tree paths that the checkpoint tree does not hold.
 * @param root - repository top-level directory.
 * @param paths - repo-relative paths to remove.
 * @returns per-path failures; a missing path is not a failure.
 */
export async function removeWorktreePaths(root: string, paths: readonly string[]): Promise<RestoreFailure[]> {
  const failures: RestoreFailure[] = []
  for (const path of paths) {
    const absolute = resolve(root, path)
    if (absolute !== root && !isInside(root, absolute)) {
      failures.push({ path, reason: 'path escapes the repository root' })
      continue
    }
    try {
      const info = await lstat(absolute)
      if (info.isDirectory()) {
        failures.push({ path, reason: 'path is a directory now; inspect it manually' })
        continue
      }
      await unlink(absolute)
    } catch (error: unknown) {
      if (isMissing(error)) continue
      failures.push({ path, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return failures
}
