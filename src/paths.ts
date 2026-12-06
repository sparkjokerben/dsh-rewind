/** Small path and file helpers shared by the Git store and the command. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

/** Convert a native path to slash-separated form for Git pathspecs. */
export function toPosix(path: string): string {
  return path.split(sep).join('/')
}

/** Whether a path is the same as, or strictly inside, a root. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

/** Canonical absolute path, resolving symlinks of the nearest existing ancestor. */
export async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    if (parent === path) return path
    return join(await canonicalPath(parent), path.slice(parent.length + 1))
  }
}

/** Lowercase hexadecimal SHA-256 of one string. */
export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Read a UTF-8 JSON file, returning undefined for a missing or unreadable file. */
export async function readJsonFile(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

/** Atomically replace one UTF-8 file through a sibling temporary file. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 })
  await rename(temporary, path)
}

/** Remove one path and, when requested, its descendants; missing paths are ignored. */
export async function removePath(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true })
}

/** Directory under `<storageDir>/workspaces` that owns one repository's objects. */
export function workspaceKey(repoRoot: string): string {
  return sha256(repoRoot).slice(0, 24)
}
