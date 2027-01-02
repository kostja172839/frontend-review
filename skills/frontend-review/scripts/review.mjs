import { readdirSync, lstatSync } from 'node:fs'
import { evidenceIndex } from './evidence.mjs'
import { Worker } from 'node:worker_threads'
import { basename, join } from 'node:path'
import { attachChunkEvidence, indexChunks } from './chunk-evidence.mjs'
import { project } from './project.mjs'
import { impact } from './impact.mjs'
import { parse } from './parse.mjs'
import { withBuild } from './build.mjs'
import { reviewBundle } from './bundle.mjs'
import { reviewRollout } from './rollout.mjs'
import { reviewRace } from './race.mjs'

import { reviewSource } from './source.mjs'
import { autoRollout } from './auto-rollout.mjs'
import { discover, qualityChecks } from './quality.mjs'
import { reviewBrowser } from './browser.mjs'
export const version = '0.8.1'
const titles = {
  bundle: 'Стартовая загрузка и отложенные маршруты',
  race: 'Порядок ответов',
  rollout: 'Совместимость версий',
}
const definitions = { bundle: reviewBundle, race: reviewRace, rollout: reviewRollout }
const adapterCheck = (id, adapter, profile) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./adapter-worker.mjs', import.meta.url), {
      workerData: { id, adapter, profile },
      env: process.env,
      stdout: true,
      stderr: true,
      execArgv: [],
    })
    worker.stdout.resume()
    worker.stderr.resume()
    let done = false
    const stop = (result, message) => {
      if (done) return
      done = true
      clearTimeout(timer)
      void worker.terminate()
      if (result) resolve(result)
      else
        reject(
          Error(
            message ||
              'Адаптер --' +
                id +
                ' не запустился. Проверьте путь, экспорт и совместимость ревизий в документации.'
          )
        )
    }
    const timer = setTimeout(() => stop(null, 'Адаптер --' + id + ' не завершился за 30 с.'), 30000)
    worker.once('message', (m) => stop(m?.result))
    worker.once('error', () => stop())
    worker.once('exit', () => stop())
  })
function merge(staticResult, dynamic) {
  const output = {
    ...staticResult,
    summary: dynamic.summary,
    findings: [...dynamic.findings, ...staticResult.findings],
  }
  output.details = { ...staticResult.details, ...dynamic.details }
  for (const key of ['scanned', 'unreadable', 'detected', 'configs'])
    if (key in staticResult.details) output.details[key] = staticResult.details[key]
  output.status =
    dynamic.status === 'fail'
      ? 'fail'
      : staticResult.status === 'warn' || staticResult.details.unreadable
        ? 'warn'
        : dynamic.status
  if (output.findings.some((f) => ['ROLLOUT_INVALID', 'RACE_INCOMPLETE'].includes(f.code)))
    output.status = 'error'
  if (staticResult.status === 'warn') output.summary += ' Отдельно проверьте замечания по коду.'
  return output
}
export async function review(opts) {
  const p = project(opts)
  const { root, head, base, mode, dirty, changes, files, omitted } = p
  const { preset } = opts
  if (preset && (dirty || head !== preset.head || base !== preset.base))
    throw Error(
      'Для --' +
        preset.flag +
        ' нужна чистая копия ' +
        preset.project +
        ' на ' +
        preset.head.slice(0, 7) +
        ' с базой ' +
        preset.base.slice(0, 7) +
        '. Для другого проекта запустите --auto.'
    )
  const ctx = {
    root,
    base,
    head,
    mode,
    changes,
    files,
    omitted,
    parse,
    entry: opts.entry,
    maxGrowth: opts.maxGrowth,
    maxRouteGrowth: opts.maxRouteGrowth,
    headDist: opts.headDist,
    baseDist: opts.baseDist,
  }
  const scope = impact(ctx)
  const discovery = discover(p)
  const selected = opts.check || [
    'bundle',
    'race',
    'rollout',
    ...(opts.auto || opts.extended ? ['source'] : []),
    ...(opts.auto ? ['browser', 'types', 'tests'] : []),
  ]
  const notes = []
  if (mode === 'snapshot')
    notes.push('Без базовой ревизии проверяется снимок исходников. Выводы об изменениях ограничены.')
  if (!changes.length) notes.push('В выбранном сравнении нет изменённых исходников поддерживаемых форматов.')
  if (omitted.length) notes.push('Пропущено крупных файлов или ссылок — ' + omitted.length + '.')
  if (scope.unparsed.length)
    notes.push('Синтаксический анализ пропустил файлы — ' + scope.unparsed.length + '.')
  if (scope.truncated) notes.push('Граф импортов ограничен по объёму. Показаны не все цепочки.')
  if (preset?.note) notes.push(preset.note)
  const checks = []
  if (!preset && (opts.race || opts.rollout))
    notes.push(
      'Сценарии относятся к явно переданным адаптерам. Соответствие адаптеров выбранной ревизии проверь отдельно.'
    )
  if (opts.auto || opts.extended)
    notes.push(
      'Обнаружено в проекте — ' +
        (discovery.stack.join(', ') || 'веб-исходники') +
        '. Автоматические сценарии охватывают только распознанные конструкции. Подробности и пропуски приведены ниже.'
    )
  if (discovery.apps.length)
    notes.push(
      'Вложенные приложения — ' +
        discovery.apps.slice(0, 12).join(', ') +
        '. Проверьте связи из общего корня и запустите --repo отдельно для каждого затронутого приложения.'
    )
  let browserChecks, quality, chunks
  const needBrowser = opts.auto && selected.includes('browser')
  const needQuality = opts.auto && selected.some((s) => ['types', 'tests'].includes(s))
  const tryVite = opts.auto && discovery.vite && !opts.headDist && !opts.baseDist
  async function processBuild(dirs) {
    if (needQuality) quality = qualityChecks(p, dirs, discovery, scope, selected)
    if (needBrowser) browserChecks = await reviewBrowser(p, dirs, opts, notes)
    if (dirs.version)
      notes.push(
        'Vite ' +
          dirs.version +
          ' · ' +
          (dirs.baseDist ? 'две временные production-сборки' : 'собрана только текущая версия') +
          '. Файлы .env не копируются.'
      )
    const result = await reviewBundle({ ...ctx, ...dirs })
    if (opts.auto && !opts.rollout && selected.includes('rollout') && dirs.baseDist) {
      chunks = {
        before: indexChunks(dirs.baseDist, join(dirs.scratch, 'base'), result.details?.beforeBuild, files),
        after: indexChunks(dirs.headDist, dirs.cwd, result.details?.afterBuild, files),
      }
    }
    return result
  }
  for (const id of selected.filter((x) => Object.hasOwn(definitions, x))) {
    try {
      let current
      if (id === 'bundle' && (opts.build || tryVite)) {
        try {
          current = await withBuild(p, processBuild, { headOnly: !base && !opts.build })
        } catch (e) {
          if (!tryVite || opts.build || !e.message.startsWith('Изменился ')) throw e
          notes.push(e.message)
          current = await withBuild(p, processBuild, { headOnly: true })
        }
      } else current = await definitions[id](ctx)
      if (id === 'bundle') {
        if (current.findings.some((f) => f.code === 'invalid-build')) current.status = 'error'
        if (current.details?.initial) {
          notes.push(
            'Размеры — gzip по файлам JS и CSS. Маршрут означает цепочку динамических импортов из манифеста. Эта метрика не измеряет время загрузки.'
          )
          if (opts.maxGrowth == null && opts.maxRouteGrowth == null)
            notes.push('Лимиты роста не заданы. Успешный замер не гарантирует допустимый размер.')
        }
      } else if (opts[id]) {
        current = merge(current, await adapterCheck(id, opts[id], { root, base, head }))
      } else if (id === 'race' && opts.auto) {
        const candidates = files
          .filter((f) => f.after?.includes('react') && /use(?:Layout)?Effect/.test(f.after))
          .map(({ path, after, changed }) => ({ path, after, changed }))
        current = merge(current, await adapterCheck('race', null, { files: candidates, root, base, head }))
        notes.push(
          'Гонки проверяются на извлечённых эффектах React с синтетическими ответами. Эффекты вне поддерживаемой модели пропускаются.'
        )
      } else if (id === 'rollout' && (opts.auto || opts.extended)) {
        const matrix = await autoRollout(ctx)
        current = merge(current, matrix)
        current.title = matrix.details.kind === 'esm' ? 'Границы локальных модулей' : matrix.title
      }
      checks.push(current)
    } catch (error) {
      const fallback = await definitions[id](
        id === 'bundle' ? { ...ctx, baseDist: undefined, headDist: undefined } : ctx
      ).catch(() => null)
      checks.push({
        id,
        title: titles[id],
        status: 'error',
        summary: error.message,
        findings: fallback?.findings || [],
        details: fallback?.details,
      })
    }
  }
  attachChunkEvidence(checks.find((c) => c.id === 'rollout')?.details, chunks)
  if (selected.includes('source')) checks.push(...reviewSource(ctx))
  if (needQuality && !quality)
    try {
      quality = await withBuild(p, (dirs) => qualityChecks(p, dirs, discovery, scope, selected), {
        headOnly: true,
        workspaceOnly: true,
      })
    } catch {
      quality = [
        {
          id: 'quality',
          title: 'Проектные проверки',
          summary: 'Не удалось подготовить временную копию проекта.',
          status: 'error',
          findings: [],
        },
      ]
    }
  if (needBrowser && !browserChecks) {
    if (tryVite && !selected.includes('bundle') && !opts.url)
      try {
        await withBuild(
          p,
          async (dirs) => {
            browserChecks = await reviewBrowser(p, dirs, opts, notes)
          },
          { headOnly: true }
        )
      } catch {
        browserChecks = [
          {
            id: 'browser',
            title: 'Проверка в Chromium',
            summary: 'Не удалось собрать проект для браузерной проверки.',
            status: 'error',
            findings: [],
          },
        ]
      }
    if (!browserChecks)
      browserChecks =
        discovery.vite && !opts.headDist && !opts.url
          ? [
              {
                id: 'browser',
                title: 'Проверка в Chromium',
                summary: 'Сборка Vite недоступна. Можно указать локальный адрес через --url.',
                status: 'skip',
                findings: [],
              },
            ]
          : await reviewBrowser(p, {}, opts, notes)
  }
  checks.push(...(quality || []), ...(browserChecks || []))
  for (const c of checks)
    for (const f of c.findings) {
      if (f.code === 'LOCAL_EXPORT_MISMATCH')
        f.fix =
          f.level === 'error'
            ? 'Восстановите экспорт или обновите импорт в текущей версии. Проверьте проектную сборку.'
            : 'Проверьте границы поставки. При независимом обновлении сохраните прежний экспорт на время перехода.'
      if (f.code === 'MF_CONTRACT_MISMATCH')
        f.fix = 'Сохраните прежний экспорт на время перехода и проверьте обновление обеих частей по очереди.'
      if (c.id === 'race' && f.level === 'error') {
        f.steps =
          'Выполните два запроса подряд. Воспроизведите указанный порядок завершения, наблюдая за данными, загрузкой и ошибкой.'
        f.fix =
          'Проверьте принадлежность ответа текущему запросу до обновления состояния, в том числе в catch и finally.'
      }
    }
  const incomplete =
    scope.truncated ||
    omitted.length ||
    scope.unparsed.length ||
    checks.some(
      (c) =>
        c.details?.skipped ||
        c.details?.truncated ||
        c.details?.unparsed ||
        c.details?.runs?.some((r) => r.incomplete)
    )
  const screenshots = opts.evidence && needBrowser && lstatSync(opts.evidence, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(opts.evidence).filter(file => /^[a-z0-9_-]+\.png$/i.test(file)).sort()
    : []
  const evidence = evidenceIndex(checks, screenshots)
  const exitCode = reviewExitCode(checks, incomplete, opts.strict)
  return {
    reportKind: 'frontend-review',
    version,
    project: preset?.project || discovery.name || basename(root),
    discovery,
    execution: opts.auto ? 'auto' : opts.extended ? 'extended' : 'classic',
    base,
    head,
    mode,
    dirty,
    changes,
    scanned: files.length,
    omitted,
    impact: scope,
    notes,
    checks,
    evidence,
    exitCode,
  }
}

export function reviewExitCode(checks, incomplete, strict) {
  if (checks.some((c) => c.status === 'error')) return 2
  if (checks.some((c) => c.status === 'fail')) return 1
  const advisoryOnly = (c) =>
    (c.id === 'responsive' || c.id === 'mobileFlows') &&
    c.status === 'info' &&
    (c.id !== 'mobileFlows' || c.findings.length > 0) &&
    c.findings.every((f) =>
      f.code === (c.id === 'responsive' ? 'MOBILE_ACTION' : 'MOBILE_FLOW_REVIEW') && f.advisory === true)
  return strict && (incomplete || checks.some((c) => c.status !== 'pass' && !advisoryOnly(c))) ? 1 : 0
}
