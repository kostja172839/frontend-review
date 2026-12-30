import { spawnSync } from 'node:child_process'
import {
  readFileSync,
  statSync,
  lstatSync,
  realpathSync,
  existsSync,
  readdirSync,
  openSync,
  readSync,
  closeSync,
} from 'node:fs'
import { resolve, relative, isAbsolute, sep } from 'node:path'

const codePattern = /\.(?:[mc]?[jt]sx?|css|scss|less|sass|vue|svelte|html)$/i
const configPattern =
  /(^|\/)(?:package|tsconfig(?:\.[^/]+)?|jsconfig|mf-manifest|module-federation|federation)\.json$/i
const excluded =
  /(^|\/)(?:node_modules|\.git|\.hg|\.svn|\.agents|\.codex|\.idea|\.cache|\.turbo|\.next|\.nuxt|\.vite|coverage|build|dist|out|storybook-static|\.pnpm-store|\.(?:claude|github|cursor)\/skills\/frontend-review)(\/|$)|(^|\/)\.env(?:\.|$)|\.(?:map|min\.js|pem|crt|key|pfx|p12)$/i
const source = (f) => codePattern.test(f) || configPattern.test(f)
export const reportMarker = '<!-- frontend-review:report -->'
function generated(root, file) {
  if (!/\.(?:html|json)$/i.test(file) || !regular(root, file)) return false
  const fd = openSync(pathIn(root, file), 'r')
  try {
    const buffer = Buffer.alloc(112)
    const length = readSync(fd, buffer, 0, buffer.length, 0)
    const prefix = buffer.toString('utf8', 0, length)
    return prefix.startsWith(reportMarker) || prefix.startsWith('{\n  "reportKind": "frontend-review",')
  } finally {
    closeSync(fd)
  }
}
export const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '?')
export function pathIn(dir, file) {
  if (
    typeof file !== 'string' ||
    !file ||
    file.includes('\\') ||
    isAbsolute(file) ||
    file.split('/').some((s) => ['', '.', '..', '.git'].includes(s) || s.includes(':'))
  )
    throw Error('Недопустимый путь в дереве файлов.')
  const target = resolve(dir, file),
    rel = relative(dir, target)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw Error('Файл за пределами проекта.')
  return target
}
export function regular(root, file) {
  let current = root
  for (const name of file.split('/')) {
    current = resolve(current, name)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink()) return false
  }
  return statSync(current).isFile()
}
function git(root, args, optional = false, input) {
  const res = spawnSync('git', ['--no-optional-locks', '-C', root, ...args], {
    maxBuffer: 180 * 1024 * 1024,
    timeout: 60000,
    input,
    windowsHide: true,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  })
  if (res.status !== 0) {
    if (optional) return null
    throw Error('Git не смог выполнить ' + args[0] + '. Проверь историю и доступность файлов.')
  }
  return res.stdout
}
const readRef = (root, ref) =>
  git(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], true)
    ?.toString()
    .trim() || null
const zlist = (root, ...args) =>
  git(root, [...args, '-z', '--', '.'])
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
function beforeTree(root, sha) {
  const files = new Map()
  for (const item of zlist(root, 'ls-tree', '-r', sha)) {
    const tab = item.indexOf('\t'),
      [mode, type, oid] = item.slice(0, tab).split(' ')
    const file = item.slice(tab + 1)
    if (type === 'blob' && mode.startsWith('100') && !excluded.test(file)) {
      pathIn(root, file)
      files.set(file, { oid, mode })
    }
  }
  return files
}
export function readBlobs(root, tree, names, limit = 150 * 1024 * 1024) {
  const buffers = new Map()
  if (!names.length) return buffers
  const oids = names.map((f) => tree.get(f).oid)
  const sizes = git(root, ['cat-file', '--batch-check=%(objectsize)'], false, oids.join('\n') + '\n')
    .toString()
    .trim()
    .split('\n')
    .map(Number)
  if (
    sizes.length !== names.length ||
    sizes.some((size) => !Number.isFinite(size)) ||
    sizes.reduce((n, x) => n + x, 0) > limit
  )
    throw Error(
      'Базовый снимок слишком велик. Ограничь --repo каталогом приложения или передай готовые dist.'
    )
  const out = git(root, ['cat-file', '--batch'], false, oids.join('\n') + '\n')
  let pos = 0
  for (const [i, name] of names.entries()) {
    const end = out.indexOf(10, pos)
    if (end < 0 || out.toString('utf8', pos, end) !== oids[i] + ' blob ' + sizes[i])
      throw Error('Не удалось прочитать Git-объект.')
    pos = end + 1
    buffers.set(name, out.subarray(pos, pos + sizes[i]))
    pos += sizes[i] + 1
  }
  return buffers
}
function walk(root, dir = '', out = []) {
  for (const item of readdirSync(resolve(root, dir), { withFileTypes: true })) {
    const name = dir ? dir + '/' + item.name : item.name
    if (excluded.test(name) || item.isSymbolicLink()) continue
    if (item.isDirectory()) walk(root, name, out)
    if (item.isFile() && source(name)) out.push(name)
    if (out.length > 15000) throw Error('Слишком много файлов. Укажи каталог одного приложения через --repo.')
  }
  return out
}
export function project(opts) {
  const root = realpathSync(opts.repo || '.')
  if (!statSync(root).isDirectory()) throw Error('--repo должен указывать на папку проекта.')
  const vcs = git(root, ['rev-parse', '--is-inside-work-tree'], true)?.toString().trim() === 'true'
  const head = vcs ? readRef(root, 'HEAD') : null
  let base = null,
    mode = 'snapshot'
  const visible = (f) => !excluded.test(f)
  const pending = vcs
    ? zlist(root, 'ls-files', '--others', '--exclude-standard').filter(
        (f) => visible(f) && !generated(root, f)
      )
    : []
  const diff = (ref) =>
    zlist(
      root,
      'diff',
      '--relative',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--name-only',
      ref
    ).filter(visible)
  if (opts.base) {
    base = vcs && readRef(root, opts.base)
    if (!base)
      throw Error(
        'Не найден --base ' + clean(opts.base) + '. Проверь git log, глубину клона и путь к репозиторию.'
      )
    mode = 'explicit'
  } else if (head && !opts.all) {
    if (pending.some(source) || diff(head).length) {
      base = head
      mode = 'worktree'
    } else if ((base = readRef(root, 'HEAD^'))) {
      mode = 'last-commit'
    }
  }
  const dirty = head ? new Set([...pending, ...diff(head)]) : new Set(pending)
  const changed = base ? new Set([...pending, ...diff(base)]) : null
  const tree = base ? beforeTree(root, base) : new Map()
  const tracked = vcs ? zlist(root, 'ls-files', '--cached').filter(visible) : []
  const current = new Set(vcs ? [...tracked, ...pending] : walk(root).filter((f) => !generated(root, f)))
  const names = [...new Set([...current, ...tree.keys()])].filter(source).sort()
  if (names.length > 15000) throw Error('Более 15 000 исходников. Запусти проверку для одного приложения.')
  const files = [],
    omitted = []
  const past = readBlobs(
    root,
    tree,
    names.filter((f) => tree.has(f) && changed.has(f)),
    80 * 1024 * 1024
  )
  let bytes = 0
  for (const path of names) {
    const p = pathIn(root, path)
    const hasFile = current.has(path) && regular(root, path)
    if (current.has(path) && !hasFile && existsSync(p)) {
      omitted.push(path)
      continue
    }
    const size = hasFile ? statSync(p).size : 0
    if (size > 2 * 1024 * 1024 || past.get(path)?.length > 2 * 1024 * 1024) {
      omitted.push(path)
      continue
    }
    bytes += size
    if (bytes > 120 * 1024 * 1024) throw Error('Более 120 МиБ исходников. Укажи подкаталог через --repo.')
    const after = hasFile ? readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : null
    const modified = !base || changed.has(path)
    const before = !base
      ? null
      : modified
        ? (past.get(path)?.toString('utf8').replace(/\r\n/g, '\n') ?? null)
        : after
    if (before === null && after === null) continue
    files.push({ path, after, before, changed: modified && (before !== after || !base) })
  }
  const changes = files.filter((f) => f.changed).map((f) => f.path)
  return {
    root,
    head,
    base,
    mode,
    dirty: dirty.size > 0,
    changes,
    files,
    omitted,
    tree,
    current,
    tracked,
    pending,
  }
}
