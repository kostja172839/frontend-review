#!/usr/bin/env node
import { join, resolve, dirname, relative, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  realpathSync,
  readdirSync,
} from 'node:fs'
import { parseArgs } from 'node:util'
const kit = fileURLToPath(new URL('./', import.meta.url))
function walk(dir, base = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.isSymbolicLink()) throw Error('Ссылка в дистрибутиве не поддерживается.')
    return d.isDirectory() ? walk(join(dir, d.name), base + d.name + '/') : [base + d.name]
  })
}
export function install({ repo, write = false, skillOnly = false }) {
  if (!repo) throw Error('Укажите --repo DIR. Для записи добавьте --write.')
  const root = realpathSync(repo)
  const src = join(kit, 'skills/frontend-review')
  const pairs = walk(src).map((name) => [join(src, name), '.agents/skills/frontend-review/' + name])
  if (!skillOnly) {
    for (const name of ['summary.mjs', 'comment.mjs', 'frontend-review.yml'])
      pairs.push([
        join(kit, 'ci', name),
        name.endsWith('.yml') ? '.github/workflows/' + name : '.github/frontend-review/' + name,
      ])
  }
  const pending = []
  for (const [from, rel] of pairs) {
    const dest = resolve(root, rel)
    let path = root
    for (const part of rel.split('/')) {
      path = join(path, part)
      const s = lstatSync(path, { throwIfNoEntry: false })
      if (s && (s.isSymbolicLink() || (path !== dest && !s.isDirectory())))
        throw Error('Неожиданный тип пути ' + rel)
    }
    const diff = relative(root, dest)
    if (isAbsolute(diff) || diff.startsWith('..')) throw Error('Некорректный путь')
    const data = readFileSync(from)
    if (existsSync(dest)) {
      if (!lstatSync(dest).isFile() || !data.equals(readFileSync(dest)))
        throw Error('Есть файл с отличающимся содержимым. Запись отменена — ' + rel)
    } else pending.push({ dest, rel, data })
  }
  if (write)
    for (const { dest, data } of pending) {
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, data, { flag: 'wx' })
    }
  return pending.map((p) => p.rel)
}
export function setupCli(args, defaultRepo) {
  try {
    const { values: v, tokens } = parseArgs({
      args,
      tokens: true,
      options: {
        repo: { type: 'string' }, write: { type: 'boolean' }, 'skill-only': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
    if (tokens.length !== Object.keys(v).length) throw Error('Duplicate or unexpected option.')
    if (v.help) {
      console.log('frontend-review setup-ci [--repo DIR] [--skill-only] [--write]\nPreview the skill and GitHub Actions files. Review them before using --write.')
      return 0
    }
    const list = install({ repo: v.repo ?? defaultRepo, write: v.write, skillOnly: v['skill-only'] })
    console.log(
      ...list.map((s) => s + '\n'),
      v.write ? 'Создано файлов — ' + list.length : 'План, без записи. Для установки добавьте --write.'
    )
    return 0
  } catch (err) {
    console.error(err.message)
    return 2
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url)
  process.exitCode = setupCli(process.argv.slice(2))
