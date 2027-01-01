import { spawn } from 'node:child_process'
import { mkdtemp, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Git, GitOptions, GitResult } from '../src/git/runner.js'

function runNodeGit(args: readonly string[], options: GitOptions): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
    })
    const maxBytes = options.maxBytes ?? 8 * 1024 * 1024
    let stdout = ''
    let stderr = ''
    let received = 0
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (received >= maxBytes) return
      const room = maxBytes - received
      stdout += chunk.length <= room ? chunk : chunk.slice(0, room)
      received += chunk.length
    })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', code => {
      resolve({ exitCode: code, stdout, stderr, truncated: received > maxBytes })
    })
    if (options.stdin === undefined) child.stdin.end()
    else child.stdin.end(options.stdin)
  })
}

export class NodeGit implements Git {
  run(args: readonly string[], options: GitOptions): Promise<GitResult> {
    return runNodeGit(args, options)
  }
}

export interface TempRepo {
  root: string
  git: NodeGit
  signal: AbortSignal
}

export async function tempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function initRepo(): Promise<TempRepo> {
  const root = await tempDir('dsh-rewind-git-')
  const git = new NodeGit()
  const signal = new AbortController().signal
  await git.run(['init', '-q', '-b', 'main'], { cwd: root, signal })
  await git.run(['config', 'user.email', 'rewind@example.com'], { cwd: root, signal })
  await git.run(['config', 'user.name', 'Rewind Test'], { cwd: root, signal })
  await git.run(['config', 'commit.gpgsign', 'false'], { cwd: root, signal })
  return { root, git, signal }
}

export async function rewriteFile(repo: TempRepo, path: string, content: string): Promise<void> {
  const file = join(repo.root, path)
  await writeFile(file, content)
  const next = new Date(Date.now() + 1_000)
  await utimes(file, next, next)
}

export async function commitFile(repo: TempRepo, path: string, content: string, message = 'init'): Promise<void> {
  await writeFile(join(repo.root, path), content)
  await repo.git.run(['add', '-A'], { cwd: repo.root, signal: repo.signal })
  await repo.git.run(['commit', '-q', '-m', message], { cwd: repo.root, signal: repo.signal })
}
