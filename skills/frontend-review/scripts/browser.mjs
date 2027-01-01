import { join } from 'node:path'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolveChromium, startLocalFactory } from './launch.mjs'
import { inspectForms } from './forms.mjs'
import { snapshotActions, inspectMobile } from './mobile-panels.mjs'
import { diagnose } from './mobile-evidence.mjs'
import { verifyPaths } from './mobile-replay.mjs'
import { reviewMobileFlows } from './mobile-flows.mjs'

import { localFile } from './static-file.mjs'
import { activeChecks } from './probe-suite.mjs'
import { dataRequest, fragmentTargets, resolveFragments } from './browser-witness.mjs'
const widthSet = [1366, 390]
const localHost = new Set(['127.0.0.1', 'localhost', '[::1]'])
export function localUrl(s) {
  const u = new URL(s)
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    !localHost.has(u.hostname) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error('Для --url нужен локальный HTTP(S) адрес без параметров и пароля.')
  return u
}
const item = (id, title, findings, summary, skip = false) => ({
  id,
  title,
  status: skip
    ? 'skip'
    : findings.some((x) => x.level === 'error')
      ? 'fail'
      : findings.length
        ? 'warn'
        : 'pass',
  findings,
  summary,
})
const problem = (code, message, fix, level = 'error') => ({ code, message, fix, level })
function fold(list) {
  const groups = new Map(),
    rank = { skip: 0, pass: 1, info: 1.5, warn: 2, fail: 3, error: 4 }
  for (const { checks, width, route } of list)
    for (const check of checks) {
      if (!groups.has(check.id))
        groups.set(check.id, {
          id: check.id,
          title: check.title,
          status: 'skip',
          findings: [],
          details: { runs: [] },
        })
      const g = groups.get(check.id)
      if (rank[check.status] > rank[g.status]) g.status = check.status
      g.details.runs.push({ width, route, status: check.status, summary: check.summary, ...check.details })
      for (const hit of check.findings) {
        const prior = g.findings.find(
          (f) =>
            f.code === hit.code &&
            f.selector === hit.selector &&
            f.message === hit.message &&
            f.route === route
        )
        if (prior) prior.widths.push(width)
        else if (g.findings.length < 24)
          g.findings.push({
            ...hit,
            route,
            widths: [width],
            steps: hit.steps || 'Открыть страницу в чистом профиле Chromium и дождаться загрузки.',
          })
      }
    }
  return [...groups.values()].map((g) => ({
    ...g,
    summary:
      g.details.runs.length === 1
        ? g.details.runs[0].summary
        : g.details.runs.filter((r) => r.status !== 'skip').length +
          ' из ' +
          g.details.runs.length +
          ' запусков дали результат. Замечаний по разным элементам — ' +
          g.findings.length +
          '.',
  }))
}
async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 2700 }).catch(() => {})
  await page
    .evaluate(() => Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 300))]))
    .catch(() => {})
}
async function visit(
  browser,
  { url, staticRoot, assetRoot, isolated, width, inject, evidence, route, desktop, replay, actionLabels }
) {
  const context = await browser.newContext({
    viewport: { width, height: width < 500 ? 844 : 900 },
    serviceWorkers: 'block',
    acceptDownloads: false,
    reducedMotion: 'reduce',
  })
  const failed = new Set(),
    external = new Set(),
    collections = new Set(),
    readbacks = []
  let substitutions = 0
  let apiCount = 0,
    errors = 0,
    denied = 0,
    missingAPI = false,
    fault = inject
  try {
    context.setDefaultTimeout(3500)
    if (context.routeWebSocket) await context.routeWebSocket('**/*', (ws) => ws.close())
    await context.route('**/*', async (handler) => {
      const req = handler.request(),
        u = new URL(req.url()),
        type = req.resourceType()
      if (u.origin !== url.origin) {
        external.add(u.origin)
        return handler.abort()
      }
      if (!['GET', 'HEAD'].includes(req.method()) && !isolated) {
        denied++
        return handler.abort()
      }
      if (dataRequest(type, u.pathname)) {
        apiCount++
        if (fault && req.method() === 'GET') {
          if (fault.empty) {
            if (u.pathname === fault.empty) {
              substitutions++
              return handler.fulfill({ json: [] })
            }
          } else {
            substitutions++
            if (fault.html)
              return handler.fulfill({
                status: 503,
                contentType: 'text/html',
                body: '<!doctype html><title>Service unavailable</title>',
              })
            return handler.fulfill({
              status: 503,
              contentType: 'application/json',
              body: '{"error":"Service unavailable"}',
            })
          }
        }
      }
      if (!staticRoot) return handler.continue()
      const file = localFile(staticRoot, u.pathname)
      if (!file) {
        // An unsupported static asset still limits the harness. Keep its
        // severity separate from eligibility for API fault injection.
        if (['fetch', 'xhr'].includes(type)) missingAPI = true
        return handler.fulfill({ status: 404, body: '' })
      }
      return handler.fulfill({ path: file })
    })
    const page = await context.newPage()
    const captures = []
    // Keep an in-memory copy of the ordinary first load of a loopback app.
    // User interactions run against these replies, never against its server.
    if (replay && !inject && width === 1366) {
      let bytes = 0,
        pending = 0
      page.on('response', (r) => {
        const req = r.request()
        const cap = req.resourceType() === 'script' ? 16e6 : 8e6
        if (
          req.method() !== 'GET' ||
          !r.ok() ||
          new URL(r.url()).origin !== url.origin ||
          !['document', 'script', 'stylesheet', 'font', 'image', 'xhr', 'fetch'].includes(
            req.resourceType()
          ) ||
          Number(r.headers()['content-length']) > cap ||
          pending++ >= 160 ||
          bytes > 28e6
        )
          return
        captures.push(
          r
            .body()
            .then((body) => {
              if (body.length > cap || bytes + body.length > 28e6) return
              bytes += body.length
              replay.set(r.url(), { status: r.status(), contentType: r.headers()['content-type'], body })
            })
            .catch(() => {})
        )
      })
    }
    page.on('pageerror', () => errors++)
    page.on('response', (resp) => {
      const req = resp.request()
      if (
        !inject &&
        width === 1366 &&
        resp.ok() &&
        req.method() === 'GET' &&
        dataRequest(req.resourceType(), new URL(req.url()).pathname) &&
        resp.url().startsWith(url.origin + '/') &&
        /json/i.test(resp.headers()['content-type'] || '') &&
        Number(resp.headers()['content-length'] || 0) < 1500000 &&
        readbacks.length < 16
      ) {
        readbacks.push(
          resp
            .json()
            .then((data) => {
              if (Array.isArray(data) && data.length) collections.add(new URL(resp.url()).pathname)
            })
            .catch(() => {})
        )
      }
      if (resp.status() >= 400 && resp.url().startsWith(url.origin + '/'))
        failed.add(resp.request().resourceType() + ' ' + resp.status())
    })
    page.on('requestfailed', (req) => {
      if (req.url().startsWith(url.origin + '/') && !req.failure()?.errorText?.includes('ABORTED'))
        failed.add(req.resourceType() + ' (сбой)')
    })
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 14500 })
    await settle(page)
    const state = await page.evaluate(() => {
      const text = (document.body?.innerText || '').trim()
      const shown = (n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden'
      const has = (q) => Array.from(document.querySelectorAll(q)).some(shown)
      return {
        empty: !text && !has('img,svg,video,canvas,button,input,textarea,iframe,[role=button]'),
        technical:
          /cannot read propert|unexpected (?:token|end of JSON)|is not valid json|is not a function|TypeError:|SyntaxError:|undefined is not|JSON\.parse:/i.test(
            text
          ),
        developerHelp: /\b(?:npm run|pnpm|yarn|bun run) (?:dev|start)\b/.test(text),
        error:
          has('[role=alert]') ||
          /не удалось|повторить|try again|retry|service unavailable|went wrong|failed to load|ошибка загрузки|\berror (?:while )?loading (?:the )?(?:page|data|content)\b|\bplease (?:try )?refresh(?:ing)? (?:this |the )?page\b/i.test(
            text
          ),
        serverError: /服务器(?:出错|错误|异常|故障)|无法加载|加载失败|重新尝试|サーバーエラー|読み込めません|erreur (?:du )?serveur|error del servidor|server error|fehler beim laden|ошибка сервера|ошибка при загрузке/i.test(text),
        count: document.querySelectorAll('input,button,[role=button],a[href]').length,
      }
    })
    state.error ||= state.serverError
    if (inject) {
      let restored = null
      const retry = page.getByRole('button', { name: /^(повторить|повторить попытку|retry|try again)$/i })
      if (evidence && substitutions)
        writeFileSync(
          join(evidence, route + '-' + inject.id + '-' + width + '.png'),
          await page.screenshot({
            timeout: 5000,
            animations: 'disabled',
            maskColor: '#d8e2ee',
            mask: [page.locator('input,textarea,[contenteditable=true]')],
          }),
          { flag: 'wx' }
        )
      if (
        inject.id === 'offline' &&
        isolated &&
        state.error &&
        (await retry.count()) === 1 &&
        (await retry.isVisible())
      ) {
        fault = false
        const before = apiCount
        await retry.click({ timeout: 2700 }).catch(() => {})
        await settle(page)
        restored =
          apiCount > before &&
          !(await retry.isVisible()) &&
          (await page.evaluate(() => document.body.innerText.trim().length > 0))
      }
      return { apiCount, state, errors, failed: [...failed], restored, substitutions }
    }
    state.actions = await snapshotActions(page)
    // The later Tab audit can scroll the page or a clipped ancestor. Capture
    // initial geometry while the two inventories are still comparable.
    const mobileGeometry = desktop?.actions
      ? await page.evaluate(
          diagnose,
          desktop.actions.map(({ selector, name }) => ({ selector, name }))
        )
      : undefined
    if (evidence) {
      mkdirSync(evidence, { recursive: true })
      writeFileSync(
        join(evidence, route + '-' + width + '.png'),
        await page.screenshot({
          timeout: 5000,
          animations: 'disabled',
          maskColor: '#d8e2ee',
          mask: [page.locator('input,textarea,[contenteditable=true]')],
        }),
        { flag: 'wx' }
      )
    }
    const runtime = []
    if (!response?.ok() || state.empty)
      runtime.push(
        problem(
          'NO_CONTENT',
          'При открытии нет доступного содержимого или HTML вернулся с ошибкой.',
          'Проверьте точку монтирования, базовый путь и запасной интерфейс.'
        )
      )
    if (errors)
      runtime.push(
        problem(
          'PAGE_EXCEPTION',
          'Необработанных исключений при открытии — ' + errors + '.',
          'Проверьте первую ошибку в консоли и компонент, который загружается на этом экране.',
          external.size || missingAPI ? 'warning' : 'error'
        )
      )
    const network = []
    if (failed.size)
      network.push(
        problem(
          'LOCAL_RESOURCE',
          'Сбои локальных ресурсов — ' + [...failed].slice(0, 6).join(', ') + '.',
          'Проверьте пути к сборке и наличие локального API.',
          missingAPI || denied ? 'warning' : 'error'
        )
      )
    if (external.size || denied)
      network.push(
        problem(
          'BLOCKED_REQUEST',
          'Ограничения прогона. Внешних источников отключено — ' +
            external.size +
            ', запросов на изменение данных пропущено — ' +
            denied +
            '.',
          'Для полного сценария воспроизведите эти зависимости локально.',
          'warning'
        )
      )
    const fragments = await page.evaluate(fragmentTargets)
    const resolved = await resolveFragments({ browser, url, width, staticRoot: assetRoot, replay }, fragments.missing)
    state.broken = fragments.missing.length - resolved
    state.hasHash = fragments.any
    const checks = [
      item(
        'runtime',
        'Открытие страницы',
        runtime,
        'Исключений — ' + errors + '. Элементов управления в DOM — ' + state.count + '.'
      ),
      item(
        'network',
        'Загрузка ресурсов',
        network,
        'Запросов данных fetch / XHR — ' + apiCount + '. Групп сбоев — ' + failed.size + '.'
      ),
      item(
        'links',
        'Переходы по якорям',
        state.broken
          ? [
              problem(
                'BROKEN_FRAGMENT',
                'Нет цели внутри страницы у ссылок — ' + state.broken + '.',
                'Уточните id секции или обработчик роутера.',
                'warning'
              ),
            ]
          : [],
        state.hasHash ? 'Якорей без цели — ' + state.broken + '.' +
          (resolved ? ' Связано с изменением фильтра при повторной проверке — ' + resolved + '.' : '') : 'Видимых якорей нет.',
        !state.hasHash
      ),
    ]
    if (!state.empty && response?.ok()) {
      const { inspectPage } = await import('./browser-checks.mjs')
      checks.push(await inspectForms(page), ...(await inspectPage(page, { width, route })))
    }
    await Promise.race([
      Promise.allSettled([...readbacks, ...captures]),
      new Promise((resolve) => setTimeout(resolve, 300)),
    ])
    if (desktop && !desktop.empty && !state.empty && response?.ok()) {
      const capture =
        evidence &&
        (async (n) => {
          const file = route + '-panel-' + n + '-' + width + '.png'
          writeFileSync(
            join(evidence, file),
            await page.screenshot({
              timeout: 2400,
              animations: 'disabled',
              maskColor: '#d8e2ee',
              mask: [page.locator('input,textarea,[contenteditable=true]')],
            }),
            { flag: 'wx' }
          )
          return file
        })
      // Serve a lazy chunk from this build only. Never fall through to a network
      // request, including the loopback server, when a disclosure is activated.
      const localAsset = (request) => {
        if (!assetRoot || request.method() !== 'GET' || request.isNavigationRequest()) return
        const u = new URL(request.url())
        if (u.origin !== url.origin) return
        const allowed = {
          script: /\.m?js$/i,
          stylesheet: /\.css$/i,
          font: /\.woff2?$/i,
          image: /\.(?:png|webp|jpe?g|gif|avif|ico|svg)$/i,
        }
        if (!allowed[request.resourceType()]?.test(u.pathname)) return
        return localFile(assetRoot, u.pathname)
      }
      const observed = []
      if (route === 'start') {
        const nav = await activeChecks(
          {
            browser,
            url,
            width,
            staticRoot: assetRoot,
            replay,
            evidence,
            observe: async (p, via) => {
              observed.push(...(await snapshotActions(p)).map((a) => ({ ...a, via })))
            },
          },
          errors || missingAPI || denied ? 'Начальная загрузка не прошла контроль.' : null
        )
        checks.push(...nav)
      }
      const { details } = await inspectMobile(
        page,
        desktop.actions,
        state.actions,
        capture,
        localAsset,
        observed,
        { actionLabels, mobileGeometry, replay, staticRoot: assetRoot, url: url.href }
      )
      await verifyPaths({ browser, url, staticRoot: assetRoot, replay, desktop: desktop.actions, details })
      const actionable = details.unresolved.filter((a) => a.reason !== 'hidden-mode')
      details.modeLimited = details.unresolved.length - actionable.length
      // Both controls require setup. Keep the evidence, but do not claim a
      // width-specific difference while neither side offers the action.
      const candidates = actionable.filter((a) => !(a.desktopDisabled && a.reason === 'disabled'))
      details.disabledBoth = actionable.length - candidates.length
      details.omittedExamples = Math.max(0, candidates.length - 5)
      const attempts = details.panels.map((p, i) => ({
        panel: i + 1,
        kind: p.kind,
        selector: p.selector,
        status: p.status,
        parent: p.parent,
        ...(p.label ? { label: p.label } : {}),
      }))
      const differences = candidates.slice(0, 5).map(({ selector, ...observation }) => ({
        ...problem(
          'MOBILE_ACTION',
          'При 390 px путь к действию не подтверждён.' +
            (observation.reason === 'clipped'
              ? ' Элемент за границей контейнера.'
              : observation.reason === 'offscreen'
                ? ' Элемент за границей окна.'
                : observation.desktopCovered
                  ? ' Перепроверьте перекрытие на широком экране.'
                  : ''),
          'Сверьте назначение ссылок и результат действия. Проверьте другой способ доступа вручную.',
          'info'
        ),
        selector,
        advisory: true,
        recovery: { ...observation, attempts, limited: details.limited },
        steps:
          'Найти элемент при 1366 px. При 390 px повторить пути из раздела «Видимые действия». ' +
          (attempts.length
            ? 'Проверено переключателей — ' + attempts.length + '.'
            : 'Подходящих переключателей в основном обходе нет.'),
      }))
      const opened = details.panels.filter((p) => p.status === 'opened').length
      const clipped = details.panels.filter((p) => p.overflowPx)
      for (const panel of clipped)
        differences.push({
          ...problem(
            'MOBILE_PANEL_CLIPPED',
            'Панель или её элемент выходит за экран на ' +
              panel.overflowPx +
              ' CSS-пикс. Прокрутка не подтверждена.',
            'Ограничьте ширину панели областью просмотра и обеспечьте доступ к кнопке закрытия.',
            'warning'
          ),
          selector: panel.selector,
          steps: 'Открыть панель при 390 px и проверить доступность действий у границ экрана.',
        })
      const extra = details.textActions
      const summary =
        'Подписанных действий на десктопе — ' +
        details.desktop +
        '. Без пары на первом экране при 390 px — ' +
        details.initialMissing +
        '. Панелей в основном обходе — ' +
        opened +
        '. Найдено пар после всех действий — ' +
        details.recovered +
        '. Без подтверждения — ' +
        details.remaining +
        '.' +
        (extra
          ? ' Дополнительно сверены текстовые элементы — ' +
            extra.desktop +
            ', без пары — ' +
            extra.remaining +
            '.'
          : '') +
        (details.observed ? ' Учтён отдельный обход меню после раскрытия.' : '') +
        ' Совпадение подписи или адреса не доказывает результат действия.' +
        (details.unstable?.length ? ' Меняются при повторе на той же ширине — ' + details.unstable.length + '.' : '') +
        (details.modeLimited ? ' Скрыты в явно ограниченном режиме — ' + details.modeLimited + '.' : '') +
        (details.disabledBoth ? ' Отключены в обоих окнах — ' + details.disabledBoth + '.' : '') +
        (details.omittedExamples
          ? ' За пределами пяти примеров — ' + details.omittedExamples + '. Полный список ниже.'
          : '') +
        (clipped.length ? ' Выход за экран у панелей — ' + clipped.length + '.' : '') +
        (details.limited ? ' Обход ограничен.' : '')
      checks.push({
        ...item(
          'responsive',
          'Доступ к действиям в узком окне',
          differences,
          summary,
          !details.desktop && !differences.length
        ),
        ...(details.unresolved.length && !clipped.length ? { status: 'info' } : {}),
        details,
      })
    }
    return {
      checks,
      apiCount,
      state,
      errors,
      failed: [...failed],
      missingAPI,
      denied,
      collections: [...collections].sort().slice(0, 2),
    }
  } finally {
    await context.close()
  }
}

export async function reviewBrowser(project, dirs, opts, notes) {
  const skip = (reason, status = 'skip') => [
    { id: 'browser', title: 'Проверка в Chromium', status, summary: reason, findings: [] },
  ]
  const runtime = resolveChromium(project.root)
  if (!runtime) return skip('Не найден Playwright с Chromium или Edge. Проверка страницы не запускалась.')
  let app, browser
  try {
    const staticRoot = dirs?.headDist || opts.headDist || project.root
    if (!opts.url && dirs?.headDist) app = await startLocalFactory(project, dirs)
    if (!opts.url && !app && !existsSync(join(staticRoot, 'index.html')))
      return skip('Нет HTML-входа. Используйте локальный адрес приложения через --url.')
    const url = localUrl(opts.url || app?.url || 'http://127.0.0.1:49197/')
    browser = await runtime.chromium.launch({
      executablePath: runtime.executablePath,
      ...(process.platform === 'win32' ? { chromiumSandbox: true } : {}),
      headless: true,
      timeout: 14000,
    })
    notes.push(
      'Playwright · Chromium ' +
        browser.version() +
        ' · ' +
        (app
          ? 'сервер проекта с временными данными'
          : opts.url
            ? 'локальная страница, только чтение'
            : 'локальные файлы через перехват запросов') +
        '. Внешние источники и WebSocket отключены.'
    )
    const results = []
    let mobileFlows
    for (const [index, path] of [
      url.pathname,
      ...(opts.routes || []).filter((p) => p !== url.pathname),
    ].entries()) {
      const target = new URL(path, url)
      if (target.origin !== url.origin) throw Error()
      const route = index ? 'page-' + (index + 1) : 'start'
      notes.push(route + ' · ' + target.pathname)
      const common = {
        url: target,
        replay: !index && (app || opts.url) ? new Map() : null,
        staticRoot: app || opts.url ? null : staticRoot,
        assetRoot: opts.url ? null : staticRoot,
        actionLabels: opts.actionLabels,
        isolated: !!app,
        route,
      }
      let desktop
      for (const width of widthSet) {
        const run = await visit(browser, { ...common, width, evidence: opts.evidence, desktop })
        if (width === 390 && !index && opts.mobileFlows) {
          mobileFlows = await reviewMobileFlows(
            { browser, url: target, staticRoot: common.assetRoot, replay: common.replay },
            opts.mobileFlows, !app && !opts.url ? opts.headDist : null
          )
        }
        if (width === 1366) desktop = run.state
        // Preserve the established mobile-first report order.
        results.splice(results.length - (width === 390 ? 1 : 0), 0, { checks: run.checks, width, route })
        if (!index && width === 1366) {
          let check = item(
            'recovery',
            'Обратная связь при отказе API',
            [],
            'Нет успешной исходной загрузки с GET-запросом к API.',
            true
          )
          if (run.apiCount && !run.failed.length && !run.missingAPI && !run.errors && !run.denied) {
            const probe = await visit(browser, {
              ...common,
              width,
              evidence: opts.evidence,
              inject: { id: 'offline' },
            })
            if (probe.failed.some((f) => f.endsWith('503'))) {
              const visible = (probe.state.error && !run.state.error) ||
                (probe.state.serverError && !run.state.serverError)
              const hits = []
              if (probe.state.empty || probe.errors)
                hits.push(
                  problem(
                    'API_CRASH',
                    'При HTTP 503 экран пуст или возникло необработанное исключение.',
                    'Добавьте обработку ошибки загрузки и действие для повторной попытки.'
                  )
                )
              else if (!visible)
                hits.push(
                  problem(
                    'API_FEEDBACK',
                    'При HTTP 503 не найден новый сигнал об ошибке. Возможен резервный интерфейс.',
                    'Проверьте, понимает ли пользователь, что данные не загрузились и как повторить попытку.',
                    'warning'
                  )
                )
              if (probe.restored === false)
                hits.push(
                  problem(
                    'RETRY',
                    'Не удалось подтвердить восстановление экрана после повторной попытки.',
                    'Проверьте сброс ошибки и повторную загрузку после восстановления сети.',
                    'warning'
                  )
                )
              check = item(
                'recovery',
                'Обратная связь при отказе API',
                hits,
                (visible
                  ? 'При HTTP 503 появился признак сообщения об ошибке.'
                  : 'При HTTP 503 проверены содержимое страницы и обработка ошибок.') +
                  (probe.restored
                    ? ' После нажатия кнопки повтора запросы возобновились и экран ошибки исчез.'
                    : '')
              )
              for (const h of hits)
                h.steps = 'Подменить локальные GET-запросы fetch и XHR ответом 503 и заново открыть экран.'
            }
          }
          run.checks.push(check)
          const ready = run.apiCount && !run.failed.length && !run.missingAPI && !run.errors && !run.denied
          const probes = ready
            ? [
                { id: 'gateway', html: true },
                ...run.collections.map((empty, i) => ({ empty, id: 'empty-' + (i + 1) })),
              ]
            : []
          const faults = { gateway: [], empty: [] },
            counts = { gateway: 0, empty: 0 }
          for (const inject of probes) {
            const sample = await visit(browser, { ...common, width, inject, evidence: opts.evidence })
            if (!sample.substitutions) continue
            const group = inject.html ? 'gateway' : 'empty'
            counts[group]++
            const safePath = /^\/(?:api\/)?[a-z-]+(?:\/[a-z-]+)?$/i.test(inject.empty || '')
              ? inject.empty
              : 'список № ' + counts[group]
            const label = inject.html ? 'HTTP 503 с HTML вместо JSON' : 'Пустой массив из GET ' + safePath
            const steps = inject.html
              ? 'Заменить ответы локальных GET fetch/XHR на HTTP 503 с Content-Type text/html. Перезагрузить страницу.'
              : 'Для GET ' +
                safePath +
                ' вернуть HTTP 200 и JSON []. Другие запросы оставить без изменений. Открыть страницу заново.'
            if (sample.errors || sample.state.empty || (sample.state.technical && !run.state.technical)) {
              const reason = sample.state.technical
                ? 'пользователь видит техническую ошибку'
                : sample.state.empty
                  ? 'экран пуст'
                  : 'возникло исключение'
              faults[group].push({
                ...problem(
                  inject.html ? 'NON_JSON_ERROR' : 'EMPTY_LIST_CRASH',
                  label + ' — ' + reason + '.',
                  inject.html
                    ? 'Проверить статус и тип ответа до разбора. Показать понятное сообщение и повтор.'
                    : 'Обработать отсутствие первой записи до обращения к её полям. Показать пустое состояние.'
                ),
                steps,
              })
            } else if (!inject.html && sample.state.error && !run.state.error) {
              faults[group].push({
                ...problem(
                  'EMPTY_LIST_FEEDBACK',
                  label + ' вызывает сообщение об ошибке.',
                  'Проверьте, допустим ли пустой результат и какое сообщение увидит пользователь.',
                  'warning'
                ),
                steps,
              })
            }
            if (inject.html && sample.state.developerHelp && !run.state.developerHelp)
              faults.gateway.push({
                ...problem(
                  'DEVELOPER_HELP',
                  'На экране сбоя видна инструкция запуска приложения из терминала.',
                  'Для production замените команду разработки на полезное действие пользователя.',
                  'warning'
                ),
                steps,
              })
          }
          run.checks.push(
            item(
              'gateway',
              'Сбой шлюза без JSON',
              faults.gateway,
              counts.gateway ? 'Проверен HTML-ответ с HTTP 503.' : 'Нет подходящего GET-запроса.',
              !counts.gateway
            ),
            item(
              'empty',
              'Пустые списки',
              faults.empty,
              'По очереди заменено непустых JSON-массивов — ' + counts.empty + '.',
              !counts.empty
            )
          )
          const unavailable =
            run.state.empty || run.errors || run.missingAPI || run.denied
              ? 'Начальная страница не прошла контроль загрузки. Дополнительные действия пропущены.'
              : common.replay && !common.replay.has(target.href)
                ? 'Нет локального снимка страницы для безопасного воспроизведения.'
                : null
          notes.push(
            'Дополнительные действия на первом экране при 1366 px выполняются в чистых контекстах без доступа к серверу. Ответы запросов синтетические.'
          )
          run.checks.push(
            ...(await activeChecks(
              {
                browser,
                url: target,
                width,
                staticRoot: common.assetRoot,
                replay: common.replay,
                evidence: opts.evidence,
              },
              unavailable
            ))
          )
        }
      }
    }
    return [...fold(results), ...(mobileFlows ? [mobileFlows] : [])]
  } catch (e) {
    if (process.env.FR_BUILD_DEBUG === '1') console.error(e)
    return skip(
      e?.code === 'EEXIST'
        ? 'Выберите пустой каталог для снимков.'
        : 'Не удалось завершить браузерную проверку. Проверьте запуск страницы, Chromium и локальный API. FR_BUILD_DEBUG=1 включает диагностику.',
      'error'
    )
  } finally {
    await browser?.close().catch(() => {})
    await app?.close()
  }
}
