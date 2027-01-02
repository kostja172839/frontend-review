#!/usr/bin/env node
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const kit = fileURLToPath(new URL('./', import.meta.url))
const locations = {
  codex: '.agents',
  claude: '.claude',
  cursor: '.cursor',
  copilot: '.github',
  generic: '.agents',
}
const usage = [
  'node install.mjs --repo DIR --agent ' + Object.keys(locations).join('|') + ' [--write]',
  'Preview a repository-local frontend-review installation. Use --write to add missing files.',
].join('\n')

function inspect(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink()) throw Error('Refusing symbolic link or junction at ' + path)
  return stat
}

// Inspect each component before descending. Recursive mkdir could silently follow a link.
function directory(root, parts, create = false) {
  let path = root
  for (const part of parts) {
    path = join(path, part)
    let stat = inspect(path)
    if (!stat && create) {
      mkdirSync(path)
      stat = inspect(path)
    }
    if (stat && !stat.isDirectory()) throw Error('Expected a directory at ' + path)
  }
  return path
}

function* files(root, parts = []) {
  const dir = join(root, ...parts)
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name)
    const stat = inspect(path)
    if (stat.isDirectory()) yield* files(root, [...parts, name])
    else if (stat.isFile()) yield { parts, name, data: readFileSync(path) }
    else throw Error('Expected a regular file at ' + path)
  }
}

export function install({ repo, agent, write = false }) {
  if (!repo?.trim() || !Object.hasOwn(locations, agent)) throw Error(usage)
  const requested = resolve(repo)
  if (!inspect(requested)?.isDirectory()) throw Error('Expected an existing repository directory at ' + requested)
  const root = realpathSync(requested)
  const source = directory(kit, ['skills', 'frontend-review'])
  const prefix = [locations[agent], 'skills', 'frontend-review']
  const pending = []

  const payload = [...files(source)]
  const names = new Set(payload.map(({ parts, name }) => [...parts, name].join('/')))
  for (const required of ['SKILL.md', 'scripts/frontend-review.mjs']) {
    if (!names.has(required)) throw Error('Incomplete distribution. Missing ' + required)
  }

  // Finish all comparisons before creating even the first directory.
  for (const { parts, name, data } of payload) {
    const dirs = [...prefix, ...parts]
    const path = join(directory(root, dirs), name)
    const stat = inspect(path)
    if (!stat) pending.push({ dirs, name, data })
    else if (!stat.isFile() || !readFileSync(path).equals(data))
      throw Error('Conflicting file at ' + path + '. Nothing written.')
  }
  if (write) {
    for (const { dirs, name, data } of pending) {
      const dir = directory(root, dirs, true)
      writeFileSync(join(dir, name), data, { flag: 'wx' })
    }
  }
  return pending.map(({ dirs, name }) => [...dirs, name].join('/'))
}

export function installCli(args, defaults = {}) {
  try {
    const { values, tokens } = parseArgs({
      args,
      options: {
        repo: { type: 'string' },
        agent: { type: 'string' },
        write: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      tokens: true,
    })
    if (tokens.length !== Object.keys(values).length) throw Error(usage)
    if (values.help) console.log(defaults.agent
      ? 'frontend-review install [--agent codex|claude|cursor|copilot|generic] [--repo DIR] [--write]\n' +
        'Preview only by default. The default destination is the current project, using Codex.'
      : usage)
    else {
      const options = { ...defaults, ...values }
      const list = install(options)
      for (const path of list) console.log(path)
      const target = locations[options.agent] + '/skills/frontend-review'
      if (!list.length) console.log('Already installed at ' + target)
      else if (values.write) console.log('Created ' + list.length + ' files in ' + target)
      else console.log('Dry run. Add --write to create ' + list.length + ' files in ' + target)
    }
    return 0
  } catch (error) {
    console.error(error.message)
    return 2
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url)
  process.exitCode = installCli(process.argv.slice(2))
