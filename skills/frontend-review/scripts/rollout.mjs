import { posix } from 'node:path'
import { inspectPlan } from './matrix.mjs'
import { parse } from './parse.mjs'

const configName =
  /(?:^|\/)(?:webpack|vite|rspack|rsbuild|next|federation|module[-.]?federation|mf)(?:[.-][^/]+)?\.[cm]?[jt]s$/i
const packageName =
  /^(?:@module-federation\/|@nx\/module-federation$|@originjs\/vite-plugin-federation$|vite-plugin-federation$)/
const title = 'Совместимость микрофронтендов'
const empty = () => ({ pairs: [], windows: [] })

function hasDependency(source) {
  try {
    const pkg = JSON.parse(source)
    return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some((k) =>
      Object.keys(pkg?.[k] ?? {}).some((name) => packageName.test(name))
    )
  } catch {
    return false
  }
}

// Read only static literals. Ignore comments, strings that resemble code and interpolations.
function walk(node, visit) {
  const pending = [node]
  while (pending.length) {
    const n = pending.pop()
    if (!n?.type) continue
    visit(n)
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) {
        for (const item of v) if (item?.type) pending.push(item)
      } else if (v?.type) pending.push(v)
    }
  }
}

function keyOf(p) {
  if (p?.type === 'ObjectProperty' && !p.computed) return p.key.name ?? p.key.value
}

function literalEntries(value) {
  if (value?.type !== 'ObjectExpression') return null
  const items = new Map()
  for (const p of value.properties) {
    const key = keyOf(p)
    if (typeof key !== 'string' || p.value?.type !== 'StringLiteral' || items.has(key)) return null
    items.set(key, { target: p.value.value, line: p.loc.start.line })
  }
  return items
}

function boundary(file, source, hasPlugin) {
  if (!source || !configName.test(file)) return null
  const maps = {}
  let marker = /(?:^|\/)(?:module[-.]?federation|federation|mf)\.config\./i.test(file)
  const ast = parse(source, file)
  if (!ast)
    return marker ||
      /ModuleFederationPlugin|@module-federation\/|@originjs\/vite-plugin-federation/.test(source)
      ? maps
      : null
  walk(ast, (n) => {
    if (n.type === 'ImportDeclaration' && packageName.test(n.source.value)) marker = true
    if (n.type === 'NewExpression' || n.type === 'CallExpression') {
      const callee = n.callee.name ?? n.callee.property?.name
      if (
        /^(?:ModuleFederationPlugin|NextFederationPlugin|withModuleFederation|pluginModuleFederation)$/.test(
          callee
        ) ||
        (callee === 'require' && packageName.test(n.arguments[0]?.value))
      )
        marker = true
    }
    const key = keyOf(n)
    if (key === 'moduleFederation') marker = true
    if (!['exposes', 'remotes', 'shared'].includes(key)) return
    const items = Object.hasOwn(maps, key) ? null : literalEntries(n.value)
    maps[key] = { line: n.loc.start.line, items }
  })
  if (!marker && !(hasPlugin && (maps.exposes || maps.remotes))) return null
  return maps
}

function collectImports(f, aliases, detected) {
  const items = new Map()
  if (!detected || !/\.[cm]?[jt]sx?$/.test(f.path) || !f.after) return items
  if (!/\b(?:loadRemote|require|import|from)\b/.test(f.after)) return items
  walk(parse(f.after, f.path), (n) => {
    const call = n.type === 'CallExpression'
    const loader = call && (n.callee.name === 'loadRemote' || n.callee.property?.name === 'loadRemote')
    const source =
      call && (loader || n.callee.type === 'Import' || n.callee.name === 'require')
        ? n.arguments[0]
        : n.source
    if (source?.type !== 'StringLiteral') return
    const id = source.value
    if (loader || [...aliases].some((alias) => id.startsWith(alias + '/'))) items.set(id, n.loc.start.line)
  })
  return items
}

function staticReview(ctx) {
  const files = ctx.files ?? []
  // A full-directory snapshot has no baseline, even if the scanner includes all files.
  const changed = new Set(ctx.mode === 'snapshot' ? [] : (ctx.changes ?? []))
  if (ctx.mode !== 'snapshot') for (const file of files) if (file.changed) changed.add(file.path)
  const hasPlugin = files.some(
    (f) => /(^|\/)package\.json$/.test(f.path) && (hasDependency(f.after) || hasDependency(f.before))
  )
  const configs = []
  const aliases = new Set()
  const findings = []
  const warn = (code, message, file, line) =>
    findings.push({ level: 'warning', code, message, file, ...(line ? { line } : {}) })
  for (const f of files) {
    const old = boundary(f.path, f.before, hasPlugin)
    const next = boundary(f.path, f.after, hasPlugin)
    if (!old && !next) continue
    configs.push(f.path)
    for (const m of [old, next]) for (const alias of m?.remotes?.items?.keys() ?? []) aliases.add(alias)
    const count = findings.length
    if (changed.has(f.path)) {
      for (const [key, label] of [
        ['exposes', 'экспорт remote'],
        ['remotes', 'псевдоним host'],
      ]) {
        const previous = old?.[key]?.items,
          updated = next?.[key]?.items
        if (!previous || !updated) continue
        for (const [name, entry] of previous) {
          const newer = updated.get(name)
          const safe = /^[\w./-]{1,90}$/.test(name) ? ' «' + name + '»' : ''
          if (!newer) {
            const code = key === 'exposes' ? 'EXPOSE_REMOVED' : 'REMOTE_ALIAS_REMOVED'
            warn(
              code,
              'В новой карте отсутствует ' + label + safe + '. Проверьте прежние импорты и откат.',
              f.path,
              next[key].line
            )
          } else if (newer.target !== entry.target) {
            const code = key === 'exposes' ? 'EXPOSE_TARGET_CHANGED' : 'REMOTE_TARGET_CHANGED'
            warn(
              code,
              'Изменена привязка. Проверьте ' + label + safe + ' в обеих смешанных парах версий.',
              f.path,
              newer.line
            )
          }
        }
      }
      if (count === findings.length) {
        warn(
          'FEDERATION_CONFIG_CHANGED',
          'Изменилась конфигурация Module Federation. Проверьте exposes, remotes и shared. Совместимость по одному diff не установлена.',
          f.path,
          next?.exposes?.line ?? next?.remotes?.line
        )
      }
    }
    for (const { target } of next?.exposes?.items?.values() ?? []) {
      if (!target.startsWith('./') && !target.startsWith('../')) continue
      const rel = posix.join(posix.dirname(f.path), target)
      const candidates = [rel]
      if (!posix.extname(rel))
        for (const ext of ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue'])
          candidates.push(rel + ext, rel + '/index' + ext)
      const path = candidates.find((c) => changed.has(c))
      if (path && !findings.some((x) => x.file === path && x.code === 'EXPOSE_SOURCE_CHANGED')) {
        warn(
          'EXPOSE_SOURCE_CHANGED',
          'Изменён возможный исходник публичного модуля remote. Проверьте его события и параметры со старым host.',
          path
        )
      }
    }
  }
  const detected = hasPlugin || configs.length > 0
  for (const f of files) {
    if (!changed.has(f.path)) continue
    const active = collectImports(f, aliases, detected)
    if (!active.size) continue
    const previous = collectImports({ ...f, after: f.before }, aliases, detected)
    for (const [id, line] of active)
      if (!previous.has(id)) {
        warn(
          'HOST_IMPORT_ADDED',
          'Возможен новый импорт remote. Проверьте наличие модуля в предыдущей версии при откате.',
          f.path,
          line
        )
      }
  }
  return { findings, configs, detected }
}

export async function reviewRollout(ctx) {
  const { findings, configs, detected } = staticReview(ctx)
  function result(status, summary, data = empty()) {
    return { id: 'rollout', title, status, summary, findings, details: { detected, configs, ...data } }
  }
  if (ctx.rollout === undefined) {
    if (findings.length)
      return result(
        'warn',
        'Есть изменения в границах микрофронтендов. Для проверки версий укажите --rollout с локальным адаптером.'
      )
    if (detected && ctx.mode === 'snapshot')
      return result(
        'skip',
        'Есть признаки Module Federation. Для сравнения версий нужна базовая ревизия либо адаптер --rollout.'
      )
    return result(
      'skip',
      detected
        ? 'Есть признаки Module Federation. В доступных файлах явных изменений контракта не найдено. Адаптер не задан.'
        : 'Признаков Module Federation в доступных файлах нет. Адаптер не задан.'
    )
  }
  const plan = await inspectPlan(ctx.rollout)
  if (!plan) {
    findings.push({
      level: 'error',
      code: 'ROLLOUT_INVALID',
      message: 'Проверьте hosts, remotes, probe и окна релиза в адаптере.',
    })
    return result('fail', 'Некорректный план проверки версий. Тесты не запускались.')
  }
  const included = plan.pairs.filter((p) => p.covered)
  const usedHosts = new Set(included.map((p) => p.host))
  const usedRemotes = new Set(included.map((p) => p.remote))
  if (plan.pairs.some((p) => !usedHosts.has(p.host) || !usedRemotes.has(p.remote))) {
    findings.push({
      level: 'warning',
      code: 'VERSION_OUTSIDE_PLAN',
      message: 'Некоторые версии не участвуют ни в одном окне. Проверьте полноту плана релиза.',
    })
  }
  for (const p of plan.pairs) {
    if (p.status === 'pass') continue
    const unknown = p.status === 'unknown'
    const level = p.covered ? 'error' : unknown ? 'warning' : 'info'
    const code = unknown ? 'PAIR_UNKNOWN' : 'PAIR_FAILED'
    const what = unknown ? 'совместимость неизвестна (' + p.reason + ')' : 'сценарий не прошёл'
    const where = p.covered ? '' : ' Пара вне заявленных окон. Проверьте, что она недостижима.'
    findings.push({
      level,
      code,
      message: 'Host ' + p.host + ' × remote ' + p.remote + ' — ' + what + '.' + where,
    })
  }
  const total = plan.pairs.length
  const passed = plan.pairs.filter((p) => p.status === 'pass').length
  const unknown = plan.pairs.filter((p) => p.status === 'unknown').length
  const green = plan.windows.filter((w) => w.status === 'pass').length
  const status =
    green < plan.windows.length ? 'fail' : findings.some((f) => f.level === 'warning') ? 'warn' : 'pass'
  return result(
    status,
    'Успешные пары ' +
      passed +
      ' из ' +
      total +
      '. Без результата ' +
      unknown +
      '. Окна без блокировок ' +
      green +
      ' из ' +
      plan.windows.length +
      '.',
    plan
  )
}
