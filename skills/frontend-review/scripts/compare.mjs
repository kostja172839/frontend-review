import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'

// Only files reachable from the selected entry are read. Check the real path
// too, since an otherwise valid path in an artifact can be a symlink.
function artifact(root, name) {
  if (
    typeof name !== 'string' ||
    !name ||
    /[:\\\0]/.test(name) ||
    isAbsolute(name) ||
    name.split('/').includes('..')
  ) {
    throw Error('Недопустимый путь в сборке ' + JSON.stringify(name))
  }
  const path = realpathSync(resolve(root, name))
  const rel = relative(root, path)
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !statSync(path).isFile()) {
    throw Error('Ожидался файл внутри сборки — ' + name)
  }
  return path
}

function list(chunk, prop) {
  const value = chunk[prop]
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((x) => typeof x !== 'string' || !x)) {
    throw Error('Некорректный список ' + prop + ' для ' + chunk.file)
  }
  return value
}

const record = (value) => value && typeof value === 'object' && !Array.isArray(value)

function measureBuild(dir, requestedEntry) {
  const root = realpathSync(dir)
  if (!statSync(root).isDirectory()) throw Error('Ожидался каталог dist')
  const manifest = ['.vite/manifest.json', 'manifest.json'].find((name) => existsSync(resolve(root, name)))
  if (!manifest) throw Error('Нет манифеста Vite. Соберите проект с --manifest.')
  const source = readFileSync(artifact(root, manifest), 'utf8').replace(/^\uFEFF/, '')
  let graph
  try {
    graph = JSON.parse(source)
  } catch {
    throw Error('Неверный JSON в ' + manifest)
  }
  if (!record(graph)) throw Error('Ожидался объект в ' + manifest)
  const entries = Object.keys(graph).filter((key) => graph[key]?.isEntry === true)
  if (!entries.length) throw Error('В манифесте нет точек входа Vite (isEntry).')
  const entry = requestedEntry ?? (entries.length === 1 ? entries[0] : null)
  if (!entry || !entries.includes(entry)) throw Error('Укажите --entry. Доступны ' + entries.join(', '))

  const cache = new Map()
  function measure(name, via, files, loaded, style = false) {
    const path = artifact(root, name)
    const ext = extname(name).toLowerCase()
    const kind = ext === '.css' ? 'css' : 'js'
    if (kind === 'js' && (style || !['.js', '.cjs', '.mjs'].includes(ext))) {
      throw Error('Ожидался JS или CSS — ' + name)
    }
    if (loaded.has(path)) return
    loaded.add(path)
    if (!cache.has(path)) {
      const data = readFileSync(path)
      cache.set(path, { raw: data.length, gzip: gzipSync(data, { level: 9 }).length })
    }
    files.push({ file: name, kind, ...cache.get(path), via })
  }

  // A sibling route starts with exactly its parents' files in cache.
  // Never reuse another sibling's cache, even when both import the same chunk.
  const tasks = [{ chain: [], loaded: new Set(), visited: new Set() }]
  const routes = []
  let initial
  for (const { chain, loaded, visited } of tasks) {
    const files = [],
      lazy = new Set()
    const queue = [[chain.at(-1) ?? entry]]
    for (const via of queue) {
      const key = via.at(-1)
      if (visited.has(key)) continue
      visited.add(key)
      const chunk = graph[key]
      if (!Object.hasOwn(graph, key) || !record(chunk)) throw Error('В манифесте отсутствует модуль ' + key)
      measure(chunk.file, via, files, loaded)
      for (const css of list(chunk, 'css')) measure(css, via, files, loaded, true)
      for (const child of list(chunk, 'imports')) {
        if (!visited.has(child)) queue.push([...via, child])
      }
      for (const child of list(chunk, 'dynamicImports')) lazy.add(child)
    }
    const totals = { js: 0, css: 0, gzip: 0, raw: 0 }
    for (const file of files) {
      totals[file.kind] += file.gzip
      totals.gzip += file.gzip
      totals.raw += file.raw
    }
    const size = { ...totals, files: files.sort((a, b) => b.gzip - a.gzip) }
    if (chain.length) routes.push({ chain, ...size })
    else initial = size
    for (const child of [...lazy].sort()) {
      if (visited.has(child)) continue
      // Do not silently truncate combinatorial graphs.
      if (tasks.length > 4096) throw Error('Больше 4096 путей отложенной загрузки. Уточните точку входа.')
      tasks.push({ chain: [...chain, child], loaded: new Set(loaded), visited: new Set(visited) })
    }
  }
  return { entry, initial, routes }
}

function readSide(dir, entry, label) {
  if (dir == null) return null
  try {
    return measureBuild(dir, entry)
  } catch (err) {
    const problem = err.code === 'ENOENT' ? 'Нет файла или каталога ' + err.path : err.message
    throw Error(label + ' — ' + problem)
  }
}

function row(a, b, limit) {
  const before = a?.gzip ?? null,
    after = b?.gzip ?? null
  const delta = before === null || after === null ? null : after - before
  return {
    before,
    after,
    delta,
    limit: limit ?? null,
    overBudget: delta !== null && limit != null && delta > limit,
  }
}

export function compare({ baseDist, headDist, entry, maxGrowth, maxRouteGrowth }) {
  for (const value of [maxGrowth, maxRouteGrowth]) {
    if (value != null && (!Number.isSafeInteger(value) || value < 0))
      throw Error('Лимит должен быть целым числом байт от нуля.')
  }
  const beforeBuild = readSide(baseDist, entry, 'Базовая сборка')
  const afterBuild = readSide(headDist, entry, 'Новая сборка')
  if (!beforeBuild && !afterBuild) throw Error('Нет сборок Vite.')
  const both = beforeBuild && afterBuild
  if (both && beforeBuild.entry !== afterBuild.entry)
    throw Error('У сборок разные точки входа. Укажите общую через --entry.')
  const initial = row(beforeBuild?.initial, afterBuild?.initial, maxGrowth)
  const byChain = (build) => new Map(build?.routes.map((r) => [JSON.stringify(r.chain), r]))
  const old = byChain(beforeBuild),
    current = byChain(afterBuild)
  const routes = [...new Set([...old.keys(), ...current.keys()])].sort().map((id) => {
    const a = old.get(id),
      b = current.get(id)
    const state = !both ? 'snapshot' : !a ? 'added' : !b ? 'removed' : 'matched'
    return { key: (b ?? a).chain.join(' → '), state, ...row(a, b, maxRouteGrowth) }
  })
  return { entry: (afterBuild ?? beforeBuild).entry, initial, routes, beforeBuild, afterBuild }
}
