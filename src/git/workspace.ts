import { mkdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { canonicalPath, isInside, toPosix, workspaceKey } from '../paths.js'
import { assertGit, type Git } from './runner.js'

export interface GitWorkspace {
  root: string
  gitDir: string
  scratch: string
  env: Readonly<Record<string, string>>
  excludes: readonly string[]
}

export type ScratchFor = (root: string) => Promise<string>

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

export class WorkspaceResolver {
  constructor(
    private readonly storageDir: string,
    private readonly git: () => Promise<Git | null>,
  ) {}

  async forCwd(cwd: string, signal: AbortSignal): Promise<GitWorkspace | null> {
    const git = await this.git()
    if (git === null) return null
    return locateWorkspace(git, cwd, root => this.scratchFor(root), signal, this.storageDir)
  }

  async forRoot(root: string, signal: AbortSignal): Promise<GitWorkspace | null> {
    return this.forCwd(root, signal)
  }

  private async scratchFor(root: string): Promise<string> {
    const directory = join(this.storageDir, 'workspaces', workspaceKey(root))
    await mkdir(directory, { recursive: true, mode: 0o700 })
    return directory
  }
}
