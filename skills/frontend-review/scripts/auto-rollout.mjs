import { indexVersions, remoteTarget, resolveLocal } from './auto-rollout-ast.mjs'
import { classifyDelivery, resolveImportFor } from './delivery.mjs'

const labels = ['до', 'после']
const title = 'Совместимость импортов при выпуске'
const safe = (name) => (/^[\p{L}\d_.$/-]{1,128}$/u.test(name) ? name : '…')

// An edge is a consumer request, never a claim about a live deployment.
function collect(versions, changed, files) {
  const resolve = versions.map((v, i) => resolveImportFor(v, files, i ? 'after' : 'before'))
  const federation = [[], []],
    local = [[], []]
  for (const [i, v] of versions.entries()) {
    for (const [file, mod] of v.modules) {
      for (const request of mod.imports) {
        const { spec, required, line } = request
        const remote = remoteTarget(v, file, spec)
        if (remote) {
          const suppliers = versions.map((x) => x.providers.get(remote.provider))
          if (!suppliers.some(Boolean)) continue
          const relevant =
            changed.has(file) ||
            changed.has(remote.config) ||
            suppliers.some((provider, j) => {
              if (!provider) return false
              const target = provider.exposes.get(remote.key)
              return (
                changed.has(provider.file) ||
                (target?.type === 'StringLiteral' &&
                  changed.has(resolveLocal(versions[j], provider.file, target.value)))
              )
            })
          if (relevant) federation[i].push({ file, line, required, ...remote })
          continue
        }
        if (!request.direct || !required.length) continue
        const target = resolve[i](file, spec)
        if (!target || (!changed.has(file) && !changed.has(target))) continue
        const other = versions[1 - i]
        const sibling = other.modules.get(file)
        if (
          !sibling?.imports.some((r) => r.direct && r.spec === spec) ||
          resolve[1 - i](file, spec) !== target
        ) {
          // A new import has no historical contract. A broken one is still a real
          // error in the current revision, including when a remote also changed.
          const edge = { file, line, target, required, currentOnly: true }
          if (i === 1 && evaluate(v, edge).status === 'fail') local[i].push(edge)
          continue
        }
        const newDemand = !sibling.imports.some(
          (r) =>
            r.spec === spec &&
            r.required.length === required.length &&
            required.every((name) => r.required.includes(name))
        )
        const apiChanged = required.some(
          (name) =>
            versions[0].modules.get(target).names?.has(name) !==
            versions[1].modules.get(target).names?.has(name)
        )
        const crossDirectory =
          file.split('/').slice(0, -1).join('/') !== target.split('/').slice(0, -1).join('/')
        if (newDemand || apiChanged || (crossDirectory && changed.has(file) && changed.has(target))) {
          local[i].push({ file, line, target, required })
        }
      }
    }
  }
  return {
    kind: federation.some((rows) => rows.length) ? 'federation' : 'esm',
    demands: federation.map((rows, i) => rows.concat(local[i])),
  }
}

function evaluate(v, edge) {
  let target = edge.target
  if (edge.provider) {
    const provider = v.providers.get(edge.provider)
    if (!provider) return { status: 'unknown', reason: 'нет однозначной конфигурации поставщика' }
    const expose = provider.exposes.get(edge.key)
    if (!expose) return { status: 'fail', reason: 'нет ключа exposes', source: provider.file }
    if (!edge.required.length)
      return { status: 'pass', reason: 'ключ exposes объявлен', source: provider.file }
    if (expose.type === 'StringLiteral') target = resolveLocal(v, provider.file, expose.value)
  }
  const mod = v.modules.get(target)
  if (!mod || mod.invalid) return { status: 'unknown', reason: 'не удалось определить исходник экспорта' }
  const missing = edge.required.filter((name) => !mod.names.has(name))
  if (!missing.length) return { status: 'pass', source: target }
  if (mod.open) return { status: 'unknown', source: target, reason: 'набор экспортов не установлен' }
  return { status: 'fail', source: target, reason: 'нет экспорта ' + missing.map(safe).join(', ') }
}

export async function autoRollout({ files = [], mode, omitted = [] } = {}) {
  const findings = []
  const details = { method: 'static', pairs: [], windows: [], contracts: [], detected: false }
  const out = (status, summary) => ({ id: 'rollout', title, status, summary, findings, details })
  const { versions, changed } = indexVersions(files)
  if (mode === 'snapshot' || !files.some((f) => f.before != null)) {
    details.delivery = classifyDelivery(files, versions, omitted, [])
    return out('skip', 'Для статической матрицы нужны две версии исходников.')
  }
  const { kind, demands } = collect(versions, changed, files)
  const delivery = classifyDelivery(files, versions, omitted, demands)
  details.delivery = delivery
  details.detected = versions.some((v) => v.providers.size || v.consumers.length)
  if (!demands.some((rows) => rows.length)) {
    return out(
      'skip',
      'В изменениях не найдено сопоставимых статических импортов и экспортов. Код проекта не запускался.'
    )
  }
  details.kind = kind
  const pairs = details.pairs
  const report = new Set()
  let errors = false
  const currentOnly = demands.flat().every((e) => e.currentOnly)
  for (const i of [0, 1]) {
    const host = labels[i]
    const checks = [[], []]
    const diagnostics = [[], []]
    for (const edge of demands[i]) {
      const results = versions.map((side, j) =>
        edge.currentOnly && j === 0 ? { status: 'unknown', reason: 'новый импорт' } : evaluate(side, edge)
      )
      const names = edge.required.map(safe)
      const provider = edge.provider ? safe(edge.provider) + '/' + safe(edge.key.slice(2)) : edge.target
      if (details.contracts.length < 200)
        details.contracts.push({
          host,
          file: edge.file,
          line: edge.line,
          provider,
          delivery: edge.delivery,
          ...(edge.currentOnly ? { currentOnly: true } : {}),
          names,
          before: results[0],
          after: results[1],
        })
      else details.truncated = true
      for (const [j, result] of results.entries()) {
        if (i !== j && edge.currentOnly) continue
        if (i !== j && edge.delivery === 'bundled') {
          diagnostics[j].push(result.status)
          if (result.status === 'fail') delivery.diagnosticMismatches++
          continue
        }
        checks[j].push(result.status)
        if (result.status === 'pass') continue
        const failed = result.status === 'fail'
        const mf = Boolean(edge.provider)
        const code = failed ? (mf ? 'MF_CONTRACT_MISMATCH' : 'LOCAL_EXPORT_MISMATCH') : 'STATIC_PAIR_UNKNOWN'
        const level = failed && (mf || (i === 1 && j === 1)) && (i !== 0 || j !== 0) ? 'error' : 'warning'
        if (level === 'error') errors = true
        const text =
          'Потребитель ' + host + ', поставщик ' + labels[j] + ' (' + provider + ') — ' + result.reason + '.'
        const signature = edge.file + ':' + edge.line + ' ' + text
        if (!report.has(signature) && findings.length >= 50) details.truncated = true
        if (!report.has(signature) && findings.length < 50) {
          findings.push({ level, code, message: text, file: edge.file, line: edge.line })
          report.add(signature)
        }
      }
    }
    for (const [j, active] of checks.entries()) {
      const other = diagnostics[j]
      if (other.includes('fail')) delivery.diagnosticFailures++
      const covered = active.length > 0 || (!other.length && !currentOnly)
      const results = covered ? active : other
      const failed = results.filter((r) => r === 'fail').length
      const unknown = results.filter((r) => r === 'unknown').length
      const status = failed ? 'fail' : !results.length || unknown ? 'unknown' : 'pass'
      pairs.push({ host, remote: labels[j], status, covered, checked: results.length, failed, unknown })
    }
  }
  const [base, remoteFirst, hostFirst, current] = pairs
  const window = (name, mixed) => {
    const blockers = [base, mixed, current].filter((pair) => pair?.covered && pair.status !== 'pass')
    return {
      name,
      hosts: mixed ? [mixed.host] : currentOnly ? [current.host] : labels,
      remotes: mixed ? [mixed.remote] : currentOnly ? [current.remote] : labels,
      blockers,
      status: blockers.some((pair) => pair.status === 'fail') ? 'fail' : blockers.length ? 'unknown' : 'pass',
    }
  }
  details.windows = currentOnly
    ? [window('Текущая версия')]
    : !remoteFirst.covered && !hostFirst.covered
      ? [window('Совместная сборка')]
      : [window('Сначала поставщик', remoteFirst), window('Сначала потребитель', hostFirst)]
  const active = pairs.filter((p) => p.covered)
  const passed = active.filter((p) => p.status === 'pass').length
  const status = errors ? 'fail' : passed === active.length && !details.truncated ? 'pass' : 'warn'
  const model = {
    bundled: 'Совместная сборка',
    federation: 'Module Federation',
    mixed: 'Несколько моделей поставки',
    package: 'Граница пакетов',
    unknown: 'Порядок выпуска неизвестен',
  }[delivery.kind]
  const summary =
    'Пары без расхождений в модели поставки — ' +
    passed +
    ' из ' +
    active.length +
    '. ' +
    model +
    '. Проверены только статические имена.'
  if (details.truncated)
    findings.push({
      level: 'warning',
      code: 'STATIC_DETAILS_LIMIT',
      message: 'Детализация ограничена 200 импортами и 50 замечаниями. В итогах учтены все найденные связи.',
    })
  return out(status, summary)
}
