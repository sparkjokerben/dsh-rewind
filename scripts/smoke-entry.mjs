#!/usr/bin/env node
/**
 * Smoke-check the built Host entry, the shipped client bundle, and the locales.
 * client.js runs inside the Web host's __ModuleLoader__, so it is checked structurally.
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(packageDir, 'lib', 'index.js')

const plugin = await import(pathToFileURL(entry).href)
const source = await readFile(entry, 'utf8')
const problems = []

if (plugin.name !== 'rewind') problems.push(`unexpected plugin name: ${String(plugin.name)}`)
if (!Array.isArray(plugin.inject) || !plugin.inject.includes('commands')) problems.push('inject must include "commands"')
if (typeof plugin.apply !== 'function') problems.push('apply must be exported')
if (plugin.Config === undefined) problems.push('Config must be exported')

const leaked = source.match(/(?:from|import)\s*\(?\s*['"]@deepseek-ai\/dsh-[^'"]+['"]/g)
if (leaked !== null) problems.push(`runtime host-package imports: ${leaked.join(', ')}`)

const client = await readFile(join(packageDir, 'client.js'), 'utf8')
if (!client.includes('window.__ModuleLoader__.load')) problems.push('client.js is not a client bundle')
if (!client.includes("id: '@gooftoken/dsh-rewind'")) problems.push('client.js registers the wrong plugin id')

for (const locale of ['en', 'zh']) {
  const text = await readFile(join(packageDir, 'locale', `${locale}.json`), 'utf8')
  try {
    JSON.parse(text)
  } catch (error) {
    problems.push(`locale/${locale}.json is invalid: ${error.message}`)
  }
}

if (problems.length > 0) {
  console.error(`dsh-rewind dist failed:\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log('dsh-rewind dist OK')
