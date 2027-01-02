#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { dirname, extname, resolve, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { lstatSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { review, version } from './review.mjs'
import { englishReport } from './english.mjs'
import { renderHtml } from './html.mjs'
import { clean, reportMarker } from './project.mjs'
import { localUrl } from './browser.mjs'
import { loadFlows } from './mobile-policy.mjs'

const help =
  `frontend-review • v` +
  version +
  `
node frontend-review.mjs --repo DIR [--base REF | --all] [параметры]

Без флагов исполнения читает исходники и Git. При локальных правках сравнивает
с HEAD, на чистой ветке с HEAD^, без истории делает снимок.
  --auto                         доверенный проект, автоматические сценарии и браузер
  --extended                     расширенная статика без исполнения кода проекта
  --check LIST                   через запятую bundle,race,rollout,source,types,tests,browser
  --url URL                      локальное приложение для --auto, GET/HEAD
  --routes /cart,/orders         до 4 дополнительных путей для --auto
  --evidence DIR                 снимки экранов --auto в новом каталоге
  --action-labels                короткие подписи путей в отчёте, только для тестовых данных
  --mobile-flows FILE.json       проверка результата доверенных сценариев на первом экране
  --device-evidence FILE.json    подтверждение команды для --mobile-flows и статического --head-dist
  --base-dist DIR --head-dist DIR готовые сборки Vite с манифестами
  --auto --check browser --head-dist DIR  готовая статика с index.html без сборки
  --entry KEY                    ключ входа Vite, если их несколько
  --max-growth N                 предел роста старта в байтах gzip
  --max-route-growth N           предел роста каждого сопоставленного пути
  --strict                       также вернуть 1 при предупреждениях и пропусках
  --lang ru|en                   язык терминала и HTML · console and HTML language
  --json                         JSON в stdout
  --out FILE.html|FILE.json      записать отчёт
  --force                        заменить свой предыдущий отчёт
  --help, -h                     эта справка
  --version, -v                  версия

Только для доверенного кода, выполняются с вашими правами
  --build                        собрать две версии локальным Vite
  --race FILE.mjs                исполнить адаптер запросов
  --rollout FILE.mjs             исполнить адаптер версий
`
const strings = [
  'lang',
  'repo',
  'base',
  'check',
  'race',
  'rollout',
  'base-dist',
  'head-dist',
  'entry',
  'max-growth',
  'max-route-growth',
  'out',
  'url',
  'routes',
  'evidence',
  'mobile-flows',
  'device-evidence',
]
const flags = ['all', 'build', 'json', 'force', 'strict', 'auto', 'extended', 'action-labels']
const options = Object.fromEntries([
  ...strings.map((k) => [k, { type: 'string' }]),
  ...flags.map((k) => [k, { type: 'boolean' }]),
  ['version', { type: 'boolean', short: 'v' }],
  ['help', { type: 'boolean', short: 'h' }],
])
function number(value) {
  if (value === undefined) return
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error('Лимит должен быть целым неотрицательным числом байт.')
  return Number(value)
}
function configure(v, preset) {
  for (const key of strings) if (key in v && !v[key].trim()) throw Error('Пустое значение --' + key)
  if (v.lang && !['ru', 'en'].includes(v.lang)) throw Error('Use --lang ru or --lang en.')
  const check = (
    v.check ??
    'bundle,race,rollout' + (v.auto || v.extended ? ',source' : '') + (v.auto ? ',types,tests,browser' : '')
  ).split(',')
  if (
    check.some((id) => !['bundle', 'race', 'rollout', 'source', 'types', 'tests', 'browser'].includes(id)) ||
    new Set(check).size !== check.length
  )
    throw Error('Укажи уникальные проверки через запятую. См. --help.')
  if (v.extended && (v.auto || v.race || v.rollout || v.build || preset))
    throw Error('--extended предназначен только для статической проверки.')
  if (v.auto && preset) throw Error('Для автоматической проверки достаточно --auto.')
  if (check.some((s) => ['types', 'tests', 'browser'].includes(s)) && !v.auto)
    throw Error('Для проверки в браузере или выполнения проекта нужен --auto.')
  if ((v.url || v.routes || v.evidence || v['action-labels'] || v['mobile-flows']) && !check.includes('browser'))
    throw Error('Добавь --auto и проверку browser.')
  if (v.url) localUrl(v.url)
  if (v['device-evidence'] && (!v['mobile-flows'] || !v['head-dist'] || v.url))
    throw Error('--device-evidence requires --mobile-flows and a static --head-dist without --url.')
  const routes = v.routes?.split(',') || []
  if (routes.length > 4 || routes.some((r) => !/^\/(?!\/)[\w./-]*$/.test(r) || r.includes('..')))
    throw Error('Укажите до 4 локальных путей без параметров.')
  if (v.evidence && lstatSync(resolve(v.evidence), { throwIfNoEntry: false }))
    throw Error('Выберите новый каталог для снимков.')
  const opts = {
    auto: v.auto,
    extended: v.extended,
    routes: [...new Set(routes)],
    url: v.url,
    evidence: v.evidence && resolve(v.evidence),
    actionLabels: v['action-labels'],
    mobileFlows: v['mobile-flows'] && loadFlows(v['mobile-flows'], v['device-evidence']),
    repo: v.repo,
    base: v.base,
    all: v.all,
    check,
    strict: v.strict,
    build: v.build,
    entry: v.entry,
    maxGrowth: number(v['max-growth']),
    maxRouteGrowth: number(v['max-route-growth']),
    out: v.out && resolve(v.out),
  }
  for (const [key, name] of [
    ['base-dist', 'baseDist'],
    ['head-dist', 'headDist'],
    ['race', 'race'],
    ['rollout', 'rollout'],
  ])
    if (v[key]) opts[name] = resolve(v[key])
  if (preset) {
    if (['race', 'rollout', 'base', 'all', 'check', 'base-dist', 'head-dist', 'entry'].some((k) => k in v))
      throw Error('Профиль --' + preset.flag + ' сам задаёт ревизии, сборки и три проверки.')
    Object.assign(opts, {
      base: preset.base,
      build: true,
      preset,
      race: preset.race,
      rollout: preset.rollout,
    })
  }
  if (opts.all && (opts.base || opts.build)) throw Error('--all несовместим с --base и --build.')
  if (opts.build && (opts.baseDist || opts.headDist)) throw Error('Выбери --build или каталоги сборок.')
  if (opts.baseDist && opts.headDist && realpathSync(opts.baseDist) === realpathSync(opts.headDist))
    throw Error('Нужны разные каталоги двух сборок.')
  if (
    !check.includes('bundle') &&
    (['entry', 'build', 'baseDist', 'maxGrowth', 'maxRouteGrowth'].some((k) => opts[k] != null) ||
      (opts.headDist && !check.includes('browser')))
  )
    throw Error('Для параметров сборки добавь bundle в --check.')
  for (const id of ['race', 'rollout'])
    if (opts[id] && !check.includes(id)) throw Error('Добавь ' + id + ' в --check.')
  if (v.force && !opts.out) throw Error('--force требует --out.')
  if (opts.out) {
    if (!['.json', '.html'].includes(extname(opts.out).toLowerCase()))
      throw Error('Отчёт должен иметь расширение .json или .html.')
    const file = lstatSync(opts.out, { throwIfNoEntry: false })
    if (file) {
      if (!v.force) throw Error('Отчёт уже существует. Выбери другое имя или добавь --force.')
      if (!file.isFile() || file.nlink !== 1 || file.size > 32 * 1024 * 1024)
        throw Error('Нельзя заменить этот файл.')
      const prev = readFileSync(opts.out, 'utf8')
      if (!prev.startsWith(reportMarker) && !prev.startsWith('{\n  "reportKind": "frontend-review",'))
        throw Error('--force заменяет только отчёт frontend-review.')
    }
  }
  return opts
}

function format(r) {
  const stamp = (ref) => ref?.slice(0, 7) ?? 'снимок'
  const lines = [
    'Frontend Review ' + version + '  /  ' + r.project,
    stamp(r.base) +
      ' → ' +
      stamp(r.head) +
      (r.dirty ? ' + локальные изменения' : '') +
      '  ·  файлов ' +
      r.scanned +
      '  ·  в проверке ' +
      r.changes.length,
  ]
  for (const c of r.checks) {
    lines.push('', '[' + c.status.toUpperCase() + '] ' + c.title + ' • ' + c.summary)
    for (const f of c.findings.slice(0, 10))
      lines.push(
        '  ' +
          [f.file && f.file + (f.line ? ':' + f.line : ''), f.code, f.message].filter(Boolean).join(' · ')
      )
    if (c.findings.length > 10) lines.push('  Ещё ' + (c.findings.length - 10) + ' в отчёте --out.')
    for (const row of (c.details?.routes ?? []).slice(0, 8))
      lines.push('  ' + row.key + '  ' + (row.before ?? '—') + ' → ' + (row.after ?? '—') + ' Б gzip')
  }
  lines.push(
    '',
    'Связанные тесты по графу импортов • ' + r.impact.tests.length,
    ...r.impact.tests.slice(0, 20).map((p) => '  ' + p),
    '',
    ...r.notes.map((n) => '· ' + n)
  )
  if (r.checks.some((c) => ['warn', 'skip'].includes(c.status)))
    lines.push('Для замеров и сценариев см. --help. Пропущенная проверка не даёт подтверждения.')
  return lines.map(clean).join('\n')
}

export async function cli(args, preset, { sourceByDefault = false } = {}) {
  try {
    const schema = preset ? { ...options, [preset.flag]: { type: 'boolean' } } : options
    const { values: v } = parseArgs({ args, options: schema, strict: true })
    if (v.help) {
      if (v.lang === 'en') {
        console.log('Frontend Review ' + version + '\n' +
          'node frontend-review.mjs --repo DIR [--base REF | --all] [--auto | --extended] [--lang en]\n' +
          'Read Git and source by default. Use --extended for static rules. --auto executes trusted code.\n' +
          'Use --auto --check browser --head-dist DIR for static files or --url URL for a loopback app.\n' +
          'Choose --check bundle,race,rollout,source,types,tests,browser or a subset.\n' +
          'Save --out FILE.html or FILE.json and --evidence NEW_DIR. --json writes raw JSON to stdout.\n' +
          'Use --mobile-flows FILE.json to verify outcomes. --device-evidence FILE.json needs a trusted static --head-dist.\n' +
          'Use --strict for warnings and skips. The full option list is available with --help in Russian.')
        return 0
      }
      console.log(help + (preset ? '  --' + preset.flag + '                 ' + preset.help + '\n' : ''))
      return 0
    }
    if (v.version) {
      console.log(version)
      return 0
    }
    // Output and target flags alone should still run the same source review as bare npx.
    // Explicit modes (including the legacy strict gate) retain their original selection.
    const simple = ['repo', 'all', 'base', 'json', 'out', 'force', 'lang']
    if (sourceByDefault && Object.keys(v).every(key => simple.includes(key))) {
      v.extended = true
      v.check = 'source'
      v.lang ??= 'en'
    }
    const opts = configure(v, preset && v[preset.flag] ? preset : null)
    const result = await review(opts)
    const json = JSON.stringify(result, null, 2)
    if (opts.out) {
      const evidence = opts.evidence && relative(dirname(opts.out), opts.evidence).split(sep).join('/')
      const body =
        extname(opts.out).toLowerCase() === '.html'
          ? reportMarker + '\n' + (v.lang === 'en' ? englishReport(result, evidence, true) : renderHtml(result, evidence))
          : json + '\n'
      mkdirSync(dirname(opts.out), { recursive: true })
      writeFileSync(opts.out, body, { encoding: 'utf8', flag: v.force ? 'w' : 'wx' })
      if (!v.json) console.error((v.lang === 'en' ? 'Report • ' : 'Отчёт • ') + clean(opts.out))
    }
    console.log(v.json ? json : v.lang === 'en' ? englishReport(result) : format(result))
    return result.exitCode
  } catch (error) {
    console.error('frontend-review • ' + clean(error.message) + '\nСправка — --help')
    return 2
  }
}
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url)
  process.exitCode = await cli(process.argv.slice(2))
