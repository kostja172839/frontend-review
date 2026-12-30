import { posix } from 'node:path'
import { resolveLocal } from './auto-rollout-ast.mjs'

const manifest = /(?:^|\/)package\.json$/
const config =
  /(?:^|\/)(webpack|vite|rspack|rsbuild|rollup|next|federation|module[-.]?federation|mf)[.-][^/]*\.(?:[cm]?[jt]s|json)$/i
const remote =
  /module[-.]?federation|vite-plugin-federation|single-spa|qiankun|System\.import\s*\(|\b(?:loadRemote|registerRemotes|registerApplication|federation)\s*\(/i
const uniq = (paths) => [...new Set(paths.filter(Boolean))].slice(0, 12)
const unknown = (reason, ...evidence) => ({ kind: 'unknown', reason, evidence: uniq(evidence) })

// Follow relative imports (including literal lazy entries) inside the same package.
// An unconnected file in a private package is not sufficient evidence for grouping.
function graph(version, roots, texts) {
  const reachable = new Set(roots)
  for (const file of reachable) {
    const mod = version.modules.get(file)
    if (!mod || mod.invalid) continue
    const deps = [...mod.reexports, ...mod.imports.filter((r) => r.direct || r.lazy).map((r) => r.spec)]
    for (const spec of deps) {
      const target = resolveLocal(version, file, spec)
      if (target && texts.has(target)) reachable.add(target)
    }
  }
  return reachable
}

function entryFor(tool, texts, version, configFile, htmlFile) {
  let spec
  if (tool === 'vite') {
    const html = texts.get(htmlFile)?.replace(/<!--[\s\S]*?-->/g, '') ?? ''
    const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0])
    if (scripts.some((s) => /\stype\s*=\s*['"]?importmap/i.test(s))) return
    const modules = scripts.filter((s) => /\stype\s*=\s*['"]?module\b/i.test(s))
    if (modules.length !== 1) return
    spec = /\ssrc\s*=\s*['"]([^'"]+)['"]/i.exec(modules[0])?.[1]
  } else if (configFile) {
    // Accept only an explicit single entry, never arrays or multiple named builds.
    spec = version.modules.get(configFile)?.build?.entry
  } else spec = './src/index'
  if (spec && !/^(?:\w+:|\/\/|\.\.\/)/.test(spec))
    return resolveLocal(version, htmlFile, './' + spec.replace(/^\//, ''))
}

// This is an inference from checked-in build inputs, not a deployment guarantee.
// Never load a bundler config or inspect credentials to establish the boundary.
function inventory(texts, pkg, version, omitted) {
  const paths = [...texts.keys()]
  const configs = paths.filter((p) => config.test(p) && !/\.d\.[cm]?ts$/.test(p))
  const facts = { texts }
  const done = (profile) => ({ ...facts, profile })
  if (omitted.length) return done(unknown('Исходники прочитаны не полностью.'))
  if (!pkg || !texts.has(pkg)) return done(unknown('Для этой группы исходников нет package.json.'))
  const htmlFile = posix.join(posix.dirname(pkg), 'index.html')
  let app
  try {
    app = JSON.parse(texts.get(pkg))
  } catch {}
  if (
    app?.private !== true ||
    ['workspaces', 'exports', 'main', 'module', 'bin', 'publishConfig', 'unpkg', 'files'].some(
      (k) => k in app
    )
  )
    return done(
      unknown('Не удалось выделить одно приватное приложение без признаков публикации пакета.', pkg)
    )
  // A known remotes map identifies remote edges, not every relative helper in
  // the host. A runtime loader or a computed map remains inconclusive.
  const file = configs[0]
  const mappings = version.modules.get(file)?.configs
  const explicit = mappings?.length === 1 && mappings[0].explicit
  const loader = paths.find(
    (p) =>
      /(?:^|\/)(?:mf-manifest|federation|module-federation)\.json$/i.test(p) ||
      ((p === pkg || /\.(?:[cm]?[jt]sx?|html)$/.test(p)) &&
        remote.test(texts.get(p)) &&
        !(
          explicit &&
          (p === file || p === pkg) &&
          !/single-spa|qiankun|System\.import|loadRemote|registerRemotes/.test(texts.get(p))
        ))
  )
  if (loader) return done(unknown('Обнаружены признаки раздельной загрузки модулей.', loader, pkg))
  const build = app.scripts?.build
  const tool =
    typeof build === 'string' &&
    /^(?:tsc(?:\s+[-\w./]+)*\s*&&\s*)?(vite|webpack|rspack|rsbuild|react-scripts)(?:\s+build)?(?:\s+--mode[ =]production)?$/.exec(
      build.trim()
    )?.[1]
  if (
    !tool ||
    (tool !== 'webpack' && !/\bbuild\b/.test(build)) ||
    Object.keys(app.scripts ?? {}).some((s) => /^(?:build|deploy|publish)[:.-]/.test(s))
  )
    return done(unknown('Не найдена однозначная команда сборки приложения.', pkg))
  if (
    configs.length > 1 ||
    (file &&
      (!file.startsWith(posix.join(posix.dirname(pkg), tool + '.config.')) ||
        !version.modules.get(file)?.build))
  )
    return done(
      unknown(
        'Возможны отдельные точки сборки, внешние модули или динамическая конфигурация.',
        pkg,
        ...configs.slice(0, 4)
      )
    )
  const entry = entryFor(tool, texts, version, file, htmlFile)
  if (!entry || !texts.has(entry) || version.modules.get(entry)?.invalid)
    return done(unknown('Не определена единственная точка входа приложения.', pkg, file))
  const roots = [entry, file].filter(Boolean)
  const evidence = uniq([pkg, tool === 'vite' && htmlFile, ...roots])
  facts.reachable = graph(version, roots, texts)
  facts.tool = tool
  return done({
    kind: 'bundled',
    reason: 'Одно приватное приложение и одна команда сборки (' + tool + ').',
    evidence,
  })
}
function owner(texts, file) {
  for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
    const pkg = posix.join(dir, 'package.json')
    if (texts.has(pkg)) return pkg
    if (dir === '.' || dir === '/') return
  }
}
// A bare package name could refer to a published dependency. Only follow an
// explicit workspace: link to one unambiguous, literal source export.
export function resolveImportFor(version, files, side) {
  const packages = new Map(),
    names = new Map()
  for (const f of files) {
    if (!manifest.test(f.path) || f[side] == null) continue
    let pkg
    try {
      pkg = JSON.parse(f[side])
    } catch {}
    packages.set(f.path, pkg)
    if (typeof pkg?.name === 'string') names.set(pkg.name, names.has(pkg.name) ? null : f.path)
  }
  return (file, spec) => {
    if (spec.startsWith('.')) return resolveLocal(version, file, spec)
    if (packages.size < 2) return
    const request = /^((?:@[\w.-]+\/)?[\w.-]+)(\/[\w./-]+)?$/.exec(spec)
    if (!request) return
    const [, name, subpath] = request
    const target = names.get(name)
    if (!target) return
    const consumer = packages.get(owner(packages, file))
    const dependency = consumer?.dependencies?.[name] ?? consumer?.devDependencies?.[name]
    if (typeof dependency !== 'string' || !/^workspace:[~^*0-9.]+$/.test(dependency)) return
    const exported = packages.get(target).exports
    const source = typeof exported === 'string' && !subpath ? exported : exported?.['.' + (subpath || '')]
    if (typeof source !== 'string' || !source.startsWith('./') || source.includes('..')) return
    return resolveLocal(version, target, source)
  }
}
function together(sides) {
  if (!sides.length) return unknown('Нет исходных файлов для анализа поставки.')
  const uncertain = sides.find((s) => s.profile.kind !== 'bundled')
  if (uncertain) return uncertain.profile
  const evidence = uniq(sides.flatMap((s) => s.profile.evidence))
  if (new Set(sides.map((s) => s.tool)).size > 1) return unknown('Изменился сборщик приложения.', ...evidence)
  return { ...sides[0].profile, evidence }
}

// Partition once per revision. A monorepo can have a private application,
// public packages and independently deployed remotes in the same source tree.
// Build each affected component's graph at most once.
function partition(files, side, version, omitted) {
  const contents = new Map(files.filter((f) => f[side] != null).map((f) => [f.path, f[side]]))
  const groups = new Map(),
    owners = new Map(),
    cache = new Map()
  for (const [path, text] of contents) {
    const pkg = owner(contents, path)
    if (!groups.has(pkg)) groups.set(pkg, new Map())
    groups.get(pkg).set(path, text)
    owners.set(path, pkg)
  }
  function component(pkg) {
    if (!cache.has(pkg)) cache.set(pkg, inventory(groups.get(pkg) ?? new Map(), pkg, version, omitted))
    return cache.get(pkg)
  }
  return { owners, component, groups }
}

function localDelivery(edge, sides) {
  const packages = []
  for (const { owners } of sides) {
    const from = owners.get(edge.file),
      to = owners.get(edge.target)
    if (from !== to && owners.has(edge.file) && owners.has(edge.target))
      return {
        kind: 'package',
        reason: 'Импорт пересекает границу пакетов. Порядок их поставки неизвестен.',
        evidence: uniq([from, to]),
      }
    packages.push(from)
  }
  if (packages[0] !== packages[1]) return unknown('Изменились границы пакета.', ...packages)
  const units = sides.map((s, i) => s.component(packages[i]))
  const profile = together(units)
  if (profile.kind !== 'bundled') return profile
  if (!units.every((s) => s.reachable?.has(edge.file) && s.reachable.has(edge.target)))
    return unknown(
      'Путь импорта от точки входа или конфигурации не подтверждён для обеих версий.',
      ...profile.evidence
    )
  return {
    ...profile,
    reason: profile.reason + ' В обеих версиях это внутренние импорты приложения или его конфигурации.',
  }
}

export function classifyDelivery(files, versions, omitted, demands) {
  const sides = versions.map((v, i) => partition(files, i ? 'after' : 'before', v, omitted))
  const kinds = new Map()
  const diagnostics = { diagnosticFailures: 0, diagnosticMismatches: 0 }
  for (const edge of demands.flat()) {
    let info
    if (edge.provider) {
      info = {
        kind: 'federation',
        reason: 'Импорт связан с настройками remotes и exposes Module Federation.',
        evidence: uniq([edge.config, ...versions.map((v) => v.providers.get(edge.provider)?.file)]),
      }
    } else info = localDelivery(edge, sides)
    edge.delivery = info.kind
    if (!kinds.has(info.kind)) kinds.set(info.kind, info)
    else {
      const current = kinds.get(info.kind)
      if (info.kind === 'bundled' && !current.evidence.includes(info.evidence[0]))
        current.reason =
          'Для каждой внутренней связи подтверждена общая сборка внутри её пакета в обеих версиях.'
      current.evidence = uniq([...current.evidence, ...info.evidence])
    }
  }
  if (!kinds.size) {
    const pkgNames = new Set(sides.flatMap((s) => [...s.groups.keys()]))
    const profile =
      pkgNames.size > 1
        ? unknown(
            'В проекте несколько пакетов. Без сопоставимых импортов их поставка не определена.',
            ...[...pkgNames].slice(0, 4)
          )
        : together(sides.filter((s) => s.groups.size).map((s) => s.component(s.groups.keys().next().value)))
    return { ...profile, scope: 'project', ...diagnostics }
  }
  const models = [...kinds.values()]
  const model =
    models.length === 1
      ? models[0]
      : {
          kind: 'mixed',
          reason: models.map((m) => m.reason).join(' '),
          evidence: uniq(models.flatMap((m) => m.evidence)),
        }
  return { ...model, scope: 'contracts', ...diagnostics }
}
