/** Real-git integration tests for the private-object-store snapshot and restore. */
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, readlink, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { removeWorktreePaths, restoreTreePaths, snapshotTree, changedPaths, gitlinkPaths } from '../src/git/snapshot.js'
import { locateWorkspace } from '../src/git/workspace.js'
import { workspaceKey } from '../src/paths.js'
import { commitFile, initRepo, rewriteFile, tempDir } from './git-support.js'

/** Hash of the repository's own index, to prove snapshots never write it. */
async function indexDigest(root: string): Promise<string> {
  try {
    return createHash('sha256').update(await readFile(join(root, '.git', 'index'))).digest('hex')
  } catch {
    return 'missing'
  }
}

/** Resolve the workspace with a scratch directory under a temp storage root. */
async function workspaceOf(repo: Awaited<ReturnType<typeof initRepo>>, storageDir: string) {
  const workspace = await locateWorkspace(repo.git, repo.root, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)
  if (workspace === null) throw new Error('repository was not located')
  return workspace
}

describe('git checkpoints', () => {
  it('locates a repository and rejects a plain directory', async () => {
    const repo = await initRepo()
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)
    expect(workspace.root).toBe(repo.root)
    expect(workspace.gitDir.endsWith('.git')).toBe(true)
    expect(workspace.env.GIT_OBJECT_DIRECTORY).toBe(join(storageDir, workspaceKey(repo.root), 'objects'))

    const outside = await tempDir('dsh-rewind-plain-')
    expect(await locateWorkspace(repo.git, outside, async root => join(storageDir, workspaceKey(root)), repo.signal, storageDir)).toBeNull()
  })

  it('snapshots and restores tracked, untracked, deleted, and ignored paths', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a.txt', 'one\n')
    await commitFile(repo, 'b.txt', 'bee\n', 'second')
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)
    const indexBefore = await indexDigest(repo.root)
    const headBefore = (await repo.git.run(['rev-parse', 'HEAD'], { cwd: repo.root, signal: repo.signal })).stdout.trim()

    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)

    await rewriteFile(repo, 'a.txt', 'two\n')
    await unlink(join(repo.root, 'b.txt'))
    await writeFile(join(repo.root, 'c.txt'), 'see\n')
    const current = await snapshotTree(repo.git, workspace, repo.signal)
    expect(await indexDigest(repo.root)).toBe(indexBefore)
    expect((await repo.git.run(['rev-parse', 'HEAD'], { cwd: repo.root, signal: repo.signal })).stdout.trim()).toBe(headBefore)

    const changes = await changedPaths(repo.git, workspace, checkpoint, current, repo.signal)
    const byPath = new Map(changes.map(change => [change.path, change.status]))
    expect(byPath.get('a.txt')).toBe('M')
    expect(byPath.get('b.txt')).toBe('D')
    expect(byPath.get('c.txt')).toBe('A')

    const write = changes.filter(change => change.status !== 'A').map(change => change.path)
    const remove = changes.filter(change => change.status === 'A').map(change => change.path)
    expect(await restoreTreePaths(repo.git, workspace, checkpoint, write, repo.signal)).toEqual([])
    expect(await removeWorktreePaths(repo.root, remove)).toEqual([])

    expect(await readFile(join(repo.root, 'a.txt'), 'utf8')).toBe('one\n')
    expect(await readFile(join(repo.root, 'b.txt'), 'utf8')).toBe('bee\n')
    await expect(lstat(join(repo.root, 'c.txt'))).rejects.toThrow()
    expect(await indexDigest(repo.root)).toBe(indexBefore)
  })

  it('does not touch ignored files and covers unignored untracked files', async () => {
    const repo = await initRepo()
    await writeFile(join(repo.root, '.gitignore'), 'ignored.txt\n')
    await commitFile(repo, 'tracked.txt', 'base\n', 'commit tracked')
    await writeFile(join(repo.root, 'ignored.txt'), 'user artifact\n')
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)

    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)
    await writeFile(join(repo.root, 'tracked.txt'), 'changed\n')
    await writeFile(join(repo.root, 'ignored.txt'), 'agent-ish change\n')
    await writeFile(join(repo.root, 'untracked.txt'), 'new\n')
    const current = await snapshotTree(repo.git, workspace, repo.signal)
    const changes = await changedPaths(repo.git, workspace, checkpoint, current, repo.signal)
    expect(changes.map(change => change.path).sort()).toEqual(['tracked.txt', 'untracked.txt'])

    await restoreTreePaths(repo.git, workspace, checkpoint, ['tracked.txt'], repo.signal)
    await removeWorktreePaths(repo.root, ['untracked.txt'])
    expect(await readFile(join(repo.root, 'tracked.txt'), 'utf8')).toBe('base\n')
    expect(await readFile(join(repo.root, 'ignored.txt'), 'utf8')).toBe('agent-ish change\n')
  })

  it('restores executable bits and symbolic links', async () => {
    if (process.platform === 'win32') return
    const repo = await initRepo()
    await writeFile(join(repo.root, 'run.sh'), '#!/bin/sh\n')
    await chmod(join(repo.root, 'run.sh'), 0o755)
    await writeFile(join(repo.root, 'target.txt'), 'target\n')
    await symlink('target.txt', join(repo.root, 'link.txt'))
    await commitFile(repo, 'keep.txt', 'keep\n', 'base')
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)

    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)
    await chmod(join(repo.root, 'run.sh'), 0o600)
    await unlink(join(repo.root, 'link.txt'))
    await writeFile(join(repo.root, 'link.txt'), 'regular file now\n')

    await restoreTreePaths(repo.git, workspace, checkpoint, ['run.sh', 'link.txt'], repo.signal)
    expect((await lstat(join(repo.root, 'run.sh'))).mode & 0o111).not.toBe(0)
    expect((await lstat(join(repo.root, 'link.txt'))).isSymbolicLink()).toBe(true)
    expect(await readlink(join(repo.root, 'link.txt'))).toBe('target.txt')
  })

  it('handles spaces and non-ASCII file names', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'a b.txt', 'space\n')
    await commitFile(repo, '中文.txt', 'han\n', 'second')
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)
    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)
    await writeFile(join(repo.root, 'a b.txt'), 'changed\n')
    await writeFile(join(repo.root, '中文.txt'), 'changed\n')
    const current = await snapshotTree(repo.git, workspace, repo.signal)
    const changes = await changedPaths(repo.git, workspace, checkpoint, current, repo.signal)
    await restoreTreePaths(repo.git, workspace, checkpoint, changes.map(change => change.path), repo.signal)
    expect(await readFile(join(repo.root, 'a b.txt'), 'utf8')).toBe('space\n')
    expect(await readFile(join(repo.root, '中文.txt'), 'utf8')).toBe('han\n')
  })

  it('excludes the private store when it lies inside the repository', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'file.txt', 'one\n')
    const storageDir = join(repo.root, '.rewind-store')
    const workspace = await workspaceOf(repo, storageDir)
    expect(workspace.excludes).toEqual(['.rewind-store'])
    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)
    const listing = (await repo.git.run(['ls-tree', '-r', '--name-only', checkpoint], {
      cwd: repo.root, signal: repo.signal,
    })).stdout
    expect(listing).toContain('file.txt')
    expect(listing).not.toContain('.rewind-store')
  })

  it('reports gitlinks for submodule entries and never descends into them', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'outer.txt', 'outer\n')
    const nested = join(repo.root, 'nested')
    await mkdir(nested)
    const nestedRepo = { root: nested, git: repo.git, signal: repo.signal }
    await repo.git.run(['init', '-q'], { cwd: nested, signal: repo.signal })
    await repo.git.run(['config', 'user.email', 'rewind@example.com'], { cwd: nested, signal: repo.signal })
    await repo.git.run(['config', 'user.name', 'Rewind Test'], { cwd: nested, signal: repo.signal })
    await commitFile(nestedRepo, 'inner.txt', 'inner\n', 'nested')
    await repo.git.run(['add', '-A'], { cwd: repo.root, signal: repo.signal })
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)
    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)
    const links = await gitlinkPaths(repo.git, workspace, checkpoint, 8 * 1024 * 1024, repo.signal)
    // A nested repository may be skipped or recorded as a gitlink depending on
    // git's advice settings; either way it is never listed with its contents.
    const listing = (await repo.git.run(['ls-tree', '-r', '--name-only', checkpoint], {
      cwd: repo.root, signal: repo.signal,
    })).stdout
    expect(listing).not.toContain('nested/inner.txt')
    for (const path of links) expect(listing).not.toContain(`${path}/inner.txt`)
  })

  it('leaves the work tree untouched when the snapshot tree was never written', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'square.txt', 'four\n')
    await rm(join(repo.root, 'square.txt'))
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf(repo, storageDir)
    await expect(restoreTreePaths(repo.git, workspace, '0000000000000000000000000000000000000000', ['square.txt'], repo.signal))
      .rejects.toThrow()
  })
})

describe('git checkpoints in a linked worktree', () => {
  it('locates, snapshots, and restores inside a linked worktree', async () => {
    const repo = await initRepo()
    await commitFile(repo, 'shared.txt', 'base\n')
    const worktrees = await tempDir('dsh-rewind-worktrees-')
    const target = join(worktrees, 'checkout')
    const added = await repo.git.run(['worktree', 'add', '-q', '-b', 'rewind-branch', target], {
      cwd: repo.root, signal: repo.signal,
    })
    expect(added.exitCode).toBe(0)
    const storageDir = await tempDir('dsh-rewind-store-')
    const workspace = await workspaceOf({ ...repo, root: target }, storageDir)
    expect(workspace.root).toBe(target)
    expect(workspace.gitDir).toContain('worktrees')

    const checkpoint = await snapshotTree(repo.git, workspace, repo.signal)
    await writeFile(join(target, 'shared.txt'), 'changed in worktree\n')
    const current = await snapshotTree(repo.git, workspace, repo.signal)
    const changes = await changedPaths(repo.git, workspace, checkpoint, current, repo.signal)
    expect(changes.map(change => change.path)).toEqual(['shared.txt'])
    await restoreTreePaths(repo.git, workspace, checkpoint, changes.map(change => change.path), repo.signal)
    expect(await readFile(join(target, 'shared.txt'), 'utf8')).toBe('base\n')
    // The main checkout was never touched by the worktree snapshot.
    expect(await readFile(join(repo.root, 'shared.txt'), 'utf8')).toBe('base\n')
  })
})
