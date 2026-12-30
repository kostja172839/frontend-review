// Read-only, same-origin GETs containing a newly entered synthetic token.
// The URL token never occurs in the response. A reflected query is not evidence.
const openURL =
  /^(?:(?:load|import|read|fetch|open|add)(?: data| a file)? (?:from |by )?|from |по |из |загрузить по |импорт по )?(?:url|link|ссылке|ссылки|адресу|web address)\s*[:…]?$/i
const importButton =
  /^(?:load|fetch|import|read|preview|загрузить|импортировать)(?: (?:the )?(?:data|file|table|csv|url|данные|таблицу|файл))?$/i
const searchButton = /^(?:search|find|filter|поиск|найти|искать)(?: (?:results|products|товары))?$/i
const refreshButton =
  /^(?:refresh|reload|refetch|обновить|перезагрузить)(?: (?:table|данные|таблицу|data|list|results))?(?: (?:from |из |по )?(?:url|source|источника|ссылке))?$/i
const retryButton = /^(?:retry|try again|повторить|попробовать снова)$/i
const tokens = ['frqueryalpha', 'frquerybravo']
const marks = ['FRAPPLE', 'FRBERRY', 'FRCEDAR']
const feedback =
  /(?:\berror\b|\bfailed\b|\bfailure\b|unavailable|try again|retry|offline|no connection|could not|cannot load|ошиб|не удалось|недоступ|нет соединени|повторить|сбой)/i

async function localClick(ctx, el) {
  if (!(await el.isVisible()) || !(await el.isEnabled()) || !(await ctx.safe(el))) return false
  return el.evaluate((e) => {
    if (
      e.closest(
        'a[href],[formaction],[contenteditable=true],[download],[target],[inert],[aria-disabled=true]'
      )
    )
      return false
    return (
      !!e.closest(
        'button,input[type=submit],input[type=button],[role=button],[role=tab],summary,[onclick]'
      ) || getComputedStyle(e).cursor === 'pointer'
    )
  })
}

async function action(ctx, page, pattern) {
  const match = page.getByText(pattern)
  for (let i = 0; i < Math.min(4, await match.count()); i++) {
    const el = match.nth(i)
    if (await localClick(ctx, el)) {
      await el.click({ timeout: 700 })
      return true
    }
  }
  return false
}

async function fields(ctx, page, opened) {
  const fields = page.locator('input:is(:not([type]), [type=text], [type=search], [type=url]):visible')
  let fallback
  for (let i = 0; i < Math.min(6, await fields.count()); i++) {
    const field = fields.nth(i)
    if (!(await field.isEditable()) || !(await ctx.safe(field))) continue
    const hint = await field.evaluate((e) => {
      const area = e.form || e.closest('[role=search]') || e.parentElement
      const unsafe =
        !area ||
        area.querySelector(
          'input[type=password],input[type=email],input[type=file],input[type=tel],[autocomplete*=cc-]'
        ) ||
        area.querySelectorAll('input:not([type=hidden],[type=submit],[type=button])').length !== 1
      if (unsafe || e.value) return null
      return [
        e.type,
        e.placeholder,
        e.name,
        e.getAttribute('aria-label'),
        e.getAttribute('role'),
        ...Array.from(e.labels || [], (l) => l.innerText),
      ]
        .join(' ')
        .slice(0, 320)
    })
    if (!hint) continue
    const scope = field.locator('xpath=ancestor::form[1]')
    const area = (await scope.count()) ? scope : field.locator('..')
    const submit = area.getByRole('button', { name: importButton }).first()
    if ((await submit.isVisible()) && (opened || /url|link|адрес|ссылк/i.test(hint))) {
      return { kind: 'url', field, button: submit, opened }
    }
    const search = area.getByRole('button', { name: searchButton }).first()
    if (!opened && (/search|filter|поиск|найти|искать/i.test(hint) || (await search.isVisible()))) {
      fallback ??= {
        kind: 'search',
        field,
        button: (await search.isVisible()) ? search : null,
        opened: false,
      }
    }
  }
  return fallback
}

async function discover(ctx, page, previous) {
  if (previous?.opened) {
    if (!(await action(ctx, page, openURL))) return
    await ctx.pause(page)
    return fields(ctx, page, true)
  }
  const direct = await fields(ctx, page, false)
  if (previous || direct?.kind === 'url') return direct
  if (await action(ctx, page, openURL)) {
    await ctx.pause(page)
    return fields(ctx, page, true)
  }
  return direct
}

function payload(shape, mark, status) {
  if (status === 503)
    return { status, contentType: 'text/html', body: '<html>\n<body>' + mark + '</body>\n</html>' }
  if (shape === 'csv')
    return { status, contentType: 'text/csv', body: 'label,amount\n' + mark + ',43\nSAMPLE,22' }
  const rows = [{ id: 1, name: mark, label: mark, title: mark, value: mark, text: mark }]
  const json = shape === 'list' ? rows : { results: rows, items: rows, data: rows, total: 1 }
  return { status, json }
}

async function observe(page) {
  return page.evaluate(
    ({ marks, feedback }) => {
      const text = document.body?.innerText || ''
      // An alert may equally announce success. Do not mask an HTTP failure simply
      // because a framework wraps its success/validation notices in role=alert.
      const invalid = [...document.querySelectorAll('[aria-invalid=true]')].some(
        (e) => e.getClientRects().length
      )
      return {
        markers: marks.filter((m) => text.toUpperCase().includes(m)),
        feedback: Boolean(invalid || /\b(?:500|503)\b/.test(text) || new RegExp(feedback, 'i').test(text)),
        blank: !text.trim() && !document.querySelector('input,button,svg,canvas'),
      }
    },
    { marks, feedback: feedback.source }
  )
}

async function waitFor(ctx, page, predicate, limit) {
  const stop = Date.now() + limit
  do {
    if (await predicate()) return true
    await ctx.pause(page, 55)
  } while (Date.now() < stop)
  return Boolean(await predicate())
}

// At most one response is assigned to each explicit interaction. Unknown
// requests are left to the session's static-only, fail-closed routing policy.
async function session(ctx, plan, run) {
  const requests = [],
    errors = []
  let current
  const page = await ctx.fresh(async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (
      u.origin !== ctx.url.origin ||
      req.method() !== 'GET' ||
      !['xhr', 'fetch'].includes(req.resourceType())
    )
      return false
    const target = u.pathname + u.search
    if (!current || !target.includes(current.token)) return false
    if (current.seen) {
      await route.abort().catch(() => {})
      current.duplicate = true
      return true
    }
    const slot = current
    slot.seen = true
    const response = await slot.reply
    try {
      if (response) await route.fulfill(response)
      else await route.abort('failed')
    } catch {
      slot.cancelled = true
    }
    return true
  })
  page.on('pageerror', () => errors.push(true))
  const form = await discover(ctx, page, plan)
  if (!form || (plan && form.kind !== plan.kind)) return
  const trigger = async (index, special) => {
    const token = tokens[index]
    const slot = { token }
    slot.reply = new Promise((resolve) => {
      slot.resolve = resolve
    })
    requests.push(slot)
    current = slot
    if (special) {
      if (!(await action(ctx, page, special))) return
    } else {
      if (!(await form.field.isVisible()) || !(await form.field.isEditable())) return
      const value = form.kind === 'url' ? new URL('/' + token + '.csv', ctx.url).href : token
      await form.field.fill(value, { timeout: 650 })
      if (form.button && !(await waitFor(ctx, page, () => slot.seen, 110))) {
        if (!(await localClick(ctx, form.button))) return
        await form.button.click({ timeout: 800 })
      }
    }
    if (!(await waitFor(ctx, page, () => slot.seen, 850))) return
    return slot
  }
  async function send(slot, mark, status = 200) {
    const count = errors.length
    slot.resolve(status ? payload(plan?.shape || (form.kind === 'url' ? 'csv' : 'list'), mark, status) : null)
    if (mark && status === 200)
      await waitFor(ctx, page, async () => (await observe(page)).markers.includes(mark), 950)
    else await ctx.pause(page, 450)
    await ctx.pause(page, 95)
    return { ...(await observe(page)), exception: errors.length > count }
  }
  try {
    return await run({ page, form, trigger, send, requests })
  } finally {
    for (const slot of requests) slot.resolve(null)
  }
}

function check() {
  return { tested: 0, findings: [], details: { cases: [], skipped: [], evidence: [] } }
}

export async function probeRequests(ctx) {
  const ordering = check(),
    resilience = check(),
    result = { ordering, resilience }
  const deadline = Date.now() + 28500
  let plan
  async function attempt(check, name, fn) {
    if (Date.now() < deadline) {
      try {
        const sample = await session(ctx, plan, fn)
        if (sample) {
          check.tested++
          check.details.cases.push({ name, ...sample })
          return sample
        }
      } catch (e) {
        if (process.env.FR_BUILD_DEBUG === '1') console.error('requests', name, e.name)
      }
    }
    check.details.skipped.push(name)
  }
  async function snap(check, page, name) {
    const file = await ctx.shot(page, 'request-' + name).catch(() => null)
    if (file) check.details.evidence.push(file)
  }
  let candidate
  const control = async ({ form, trigger, send, page, requests }) => {
    const before = await observe(page)
    if (before.markers.length) return
    candidate = {
      kind: form.kind,
      opened: form.opened,
      shape: plan?.shape || (form.kind === 'url' ? 'csv' : 'list'),
    }
    candidate.selector = await form.field.evaluate((input) => {
      const parts = []
      for (let e = input; e.parentElement; e = e.parentElement)
        parts.unshift(':nth-child(' + (Array.prototype.indexOf.call(e.parentElement.children, e) + 1) + ')')
      return 'html > ' + parts.join(' > ')
    })
    const a = await trigger(0)
    if (!a) return
    const state = await send(a, marks[0])
    if (
      state.exception ||
      state.feedback ||
      !state.markers.includes(marks[0]) ||
      requests.some((s) => s.duplicate)
    )
      return
    plan = candidate
    return { ...plan, state }
  }
  let baseline = await attempt(resilience, 'control', control)
  if (!baseline && candidate?.kind === 'search') {
    plan = { ...candidate, shape: 'object' }
    baseline = await attempt(resilience, 'control-object', control)
  }
  if (!baseline) {
    ordering.details.skipped.push('control')
    return result
  }
  const selector = plan.selector
  const start =
    (plan.opened ? 'Открыть вкладку импорта по ссылке. ' : '') +
    (plan.kind === 'url'
      ? 'Ввести локальный URL CSV и запустить загрузку. '
      : 'Выполнить поиск с тестовым значением. ')
  const hit = (check, code, message, steps, fix, level = 'error') => {
    if (!check.findings.some((f) => f.code === code))
      check.findings.push({ code, level, selector, message, steps: start + steps, fix })
  }
  const orderFix =
    'Сверять номер попытки при записи данных и ошибки. Отменять предыдущий запрос при новом вводе.'
  for (const name of ['reverse', 'aba', 'late-error', 'pending']) {
    await attempt(ordering, name, async ({ trigger, send, page, requests }) => {
      const a = await trigger(0)
      if (!a) return
      const b = await trigger(1)
      if (!b) return
      const aba = name === 'aba',
        lateError = name === 'late-error',
        pending = name === 'pending'
      const latest = aba ? await trigger(0) : b
      if (!latest) return
      const sequence = []
      if (pending) {
        const early = await send(a, marks[0])
        sequence.push(early)
        const final = await send(b, marks[1])
        if (!final.markers.includes(marks[1]) || requests.some((r) => r.duplicate)) return
        return { sequence: [...sequence, final], oldVisibleWhilePending: early.markers.includes(marks[0]) }
      }
      const marker = aba ? marks[2] : marks[1]
      const fresh = await send(latest, marker)
      if (!fresh.markers.includes(marker)) return
      sequence.push(fresh)
      if (name === 'reverse') await snap(ordering, page, 'latest')
      if (aba) sequence.push(await send(b, marks[1]))
      const old = await send(a, lateError ? null : marks[0], lateError ? 0 : 200)
      sequence.push(old)
      if (requests.some((r) => r.duplicate)) return
      const stale = sequence.slice(1).some((s) => !s.markers.includes(marker) && s.markers.length)
      if (stale) {
        await snap(ordering, page, 'replaced-' + name)
        hit(
          ordering,
          'STALE_RESULT',
          'Запоздалый ответ заменяет уже показанный результат последнего запроса.',
          (aba ? 'Быстро отправить A → B → A.' : 'До ответа A отправить B.') +
            ' Завершить запросы в обратном порядке. Сверить данные после каждого ответа.',
          orderFix
        )
      }
      if (lateError && !fresh.feedback && old.feedback && old.markers.includes(marker)) {
        await snap(ordering, page, 'stale-error')
        hit(
          ordering,
          'STALE_ERROR',
          'Сбой старого запроса показан поверх нового успешного результата.',
          'Запустить B до завершения A. Вернуть успех B и оборвать A. Проверить сообщение об ошибке.',
          orderFix
        )
      }
      return { sequence, stale, cancelled: requests.filter((r) => r.cancelled).length }
    })
  }
  for (const status of [503, 500]) {
    await attempt(resilience, 'http-' + status, async ({ trigger, send, page }) => {
      const a = await trigger(0)
      if (!a) return
      const state = await send(a, marks[2], status)
      if (state.markers.includes(marks[2]) && !state.feedback) {
        await snap(resilience, page, 'http-' + status)
        hit(
          resilience,
          'HTTP_ERROR_AS_DATA',
          'Содержимое ответа HTTP ' + status + ' отобразилось как данные без видимого сообщения о сбое.',
          'Вернуть HTTP ' +
            status +
            (status === 503 ? ' с HTML' : ' с обычным телом данных') +
            ', содержащим маркер FRCEDAR. Проверить, попал ли маркер в результат.',
          'Проверять статус до чтения ответа. Сохранять введённое значение и предлагать повтор.'
        )
      } else if (state.blank || (state.exception && !state.feedback)) {
        await snap(resilience, page, 'failure-' + status)
        hit(
          resilience,
          'HTTP_UNHANDLED',
          'При HTTP ' + status + ' возникла необработанная ошибка или опустел экран.',
          'Вернуть HTTP ' + status + ' и проверить доступность формы и сообщения об отказе.',
          'Обработать ошибку ответа, оставить форму доступной и предложить повтор.'
        )
      }
      return { status, state }
    })
  }
  await attempt(resilience, 'offline-retry', async ({ trigger, send, page }) => {
    const a = await trigger(0)
    if (!a) return
    const state = await send(a, null, 0)
    if (!state.feedback && (state.exception || state.blank)) {
      await snap(resilience, page, 'offline')
      hit(
        resilience,
        'OFFLINE_UNHANDLED',
        'Обрыв запроса вызвал исключение или пустой экран без видимой ошибки.',
        'Оборвать GET, затем восстановить сеть и повторить ввод.',
        'Поддержать отказ сети и повтор операции без перезагрузки.'
      )
    }
    let retry = await trigger(0, retryButton)
    if (!retry) retry = await trigger(1)
    if (!retry) return { state, retry: 'skipped' }
    const recovered = await send(retry, marks[1])
    return { state, recovered, retry: recovered.markers.includes(marks[1]) ? 'observed' : 'unconfirmed' }
  })
  await attempt(resilience, 'refresh', async ({ trigger, send, page }) => {
    const a = await trigger(0)
    if (!a) return
    const original = await send(a, marks[0])
    if (!original.markers.includes(marks[0])) return
    const refresh = await trigger(0, refreshButton)
    if (!refresh) return
    const state = await send(refresh, null, 0)
    if (state.exception && !state.feedback && state.markers.includes(marks[0])) {
      await snap(resilience, page, 'refresh')
      hit(
        resilience,
        'REFRESH_UNHANDLED',
        'Обновление вызвало необработанное исключение. На экране остались старые данные без распознанного предупреждения.',
        'После успешного ответа нажать обновление данных и оборвать GET. Сравнить таблицу и статус до и после.',
        'Перехватить отказ обновления, обозначить предыдущую версию данных и предоставить повтор.'
      )
    }
    const retry = await trigger(0, refreshButton)
    const recovered = retry ? await send(retry, marks[1]) : null
    return { original, state, recovered }
  })
  return result
}
