// Read-only outside a disposable page. Do not select actions by matching a
// substring of an arbitrary label, follow links, press Enter, or submit forms.
function inventory() {
  const selector = (e) => {
    const path = []
    for (; e?.parentElement; e = e.parentElement)
      path.unshift(':nth-child(' + (Array.prototype.indexOf.call(e.parentElement.children, e) + 1) + ')')
    return 'html > ' + path.join(' > ')
  }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.right > 0 &&
      r.x < innerWidth &&
      getComputedStyle(el).visibility === 'visible' &&
      !el.closest('[hidden],[inert],[aria-hidden=true i]')
    )
  }
  const isModal = (el) => {
    if (el.matches(':modal,[aria-modal=true i]')) return true
    if (el.matches('[aria-modal=false i]')) return false
    // A non-modal dialog is allowed to expose background controls.
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const css = getComputedStyle(n),
        r = n.getBoundingClientRect()
      if (
        ['absolute', 'fixed'].includes(css.position) &&
        css.pointerEvents !== 'none' &&
        r.x <= 1 &&
        r.y <= 1 &&
        r.right >= innerWidth - 1 &&
        r.bottom >= innerHeight - 1
      )
        return true
    }
    return false
  }
  const popup = [...document.querySelectorAll('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]')]
    .filter(visible)
    .at(-1)
  const root = popup || document
  const sensitive = (e) => e?.querySelector('input[type=password],input[type=file],input[autocomplete^=cc-]')
  const avoid =
    /(?:pay|order|buy|delete|reset|destroy|upload|save|charge|publish|submit|download|login|password|token|key|otp|card|pin|account|удал|парол|оплат|купить|заказ|отправ|сохран|публика)/iu
  const dimensions =
    /^(?:change |edit |set |adjust )?(?:(?:image|canvas|page|object|picture|document) )?(?:resize|size|dimensions|resolution)(?: (?:image|canvas|page|object|picture|document))?$|^(?:изменить )?размер(?:ы| изображения| холста)?$/iu
  const menu = /^(?:image|canvas|format|изображение|холст|формат|tools|инструменты|view|вид|edit|правка)$/iu
  const opens =
    /^(?:(?:open|show|edit) )?(?:settings|preferences|options|filters|dialog|modal|modal dialog|details|display settings|preview|properties|help|about)$|^(?:(?:открыть|показать) )?(?:настройки|диалог|окно|свойства|фильтры|справка)$/iu
  const actions = []
  for (const e of [...root.querySelectorAll('button,[role=button],[role=menuitem],a[aria-haspopup]')].slice(
    0,
    350
  )) {
    if (
      !visible(e) ||
      e.matches(':disabled,[aria-disabled=true i]') ||
      e.closest('form,[form],[formaction],[download],[contenteditable=true]') ||
      (e.closest('a') && !/^(?:#|javascript:void\(0\);?)$/i.test(e.closest('a').getAttribute('href') || '#'))
    )
      continue
    const text = (e.innerText || '')
      .trim()
      .split('\n')[0]
      .replace(/[.…]+$/g, '')
      .trim()
    const label = (e.getAttribute('aria-label') || text || e.title || '').trim()
    if (avoid.test([text, e.title, label, e.id].join(' '))) continue
    const kind = popup
      ? /^(ok|apply|resize|применить|ок|изменить размер)$/iu.test(label)
        ? 'apply'
        : ''
      : dimensions.test(label)
        ? 'size'
        : menu.test(label) && e.matches('[role=menuitem],[aria-haspopup]')
          ? /^(image|canvas|format|изображение|холст|формат)$/iu.test(label)
            ? 'geometry'
            : 'menu'
          : opens.test(label)
            ? 'open'
            : ''
    if (kind) {
      const item = { kind, selector: selector(e) }
      if (kind === 'size' && /^(?:resize|edit |change |изменить )/iu.test(label)) actions.unshift(item)
      else actions.push(item)
    }
  }
  const numbers = []
  for (const e of [...root.querySelectorAll('input[type=number]')].slice(0, 64)) {
    if (
      !visible(e) ||
      e.matches(':disabled,[readonly],[aria-disabled=true i]') ||
      e.closest('[contenteditable=true]') ||
      sensitive(e.form || popup)
    )
      continue
    const row = e.closest('tr')
    const hint = [
      e.name,
      e.id,
      e.getAttribute('aria-label'),
      e.labels?.[0]?.innerText,
      row?.querySelector('th')?.innerText,
    ].join(' ')
    if (avoid.test(hint)) continue
    const axis = /width|ширин/iu.test(hint) ? 'width' : /height|высот/iu.test(hint) ? 'height' : null
    if (
      !axis &&
      !e.min &&
      !e.max &&
      !/quantity|amount|length|count|duration|distance|weight|количеств|длина|вес|время|длительность/iu.test(
        hint
      )
    )
      continue
    const percent = /%|percent|процент/iu.test(hint + (row?.innerText || ''))
    const min = e.min ? Number(e.min) : null,
      max = e.max ? Number(e.max) : null
    // Extreme magnitudes must never reach live preview code or allocate canvas memory.
    const copy = e.cloneNode(false)
    copy.removeAttribute('form')
    copy.value = '1e100'
    const nativeLargeRejected = !copy.validity.valid
    copy.value = '1e999'
    const largeSanitized = !copy.value
    copy.value = 'invalid'
    numbers.push({
      selector: selector(e),
      axis,
      percent,
      min,
      max,
      step: Number(e.step) || 1,
      nativeLargeRejected,
      largeSanitized,
      malformedSanitized: !copy.value,
    })
  }
  const heading =
    popup?.querySelector('h1,h2,h3,h4,[role=heading]')?.innerText || popup?.getAttribute('aria-label') || ''
  const sizeDialog =
    !!popup &&
    dimensions.test(heading.trim()) &&
    !sensitive(popup) &&
    !avoid.test(popup.innerText.slice(0, 650)) &&
    !!numbers.some((x) => x.axis)
  const pairs = []
  for (const e of [...document.querySelectorAll('button,output,[role=status],canvas,span')].slice(0, 1000)) {
    if (!visible(e) || popup?.contains(e)) continue
    const m =
      e.tagName === 'CANVAS'
        ? [null, e.width, e.height]
        : /^(\d{1,5})\s*[x×]\s*(\d{1,5})(?:\s*px)?$/i.exec((e.innerText || '').trim())
    if (m) pairs.push({ selector: selector(e), width: +m[1], height: +m[2] })
  }
  return {
    popup: popup ? selector(popup) : null,
    modal: popup && isModal(popup),
    sizeDialog,
    actions,
    numbers,
    pairs,
  }
}

async function act(ctx, page, action) {
  const el = page.locator(action.selector)
  if (!(await ctx.safe(el))) return false
  // Revalidate after the safety check, since the path can change during hydration.
  const current = await page.evaluate(inventory)
  if (!current.actions.some((a) => a.selector === action.selector && a.kind === action.kind)) return false
  if (action.kind === 'apply' && !current.sizeDialog) return false
  await el.click({ timeout: 750 })
  await ctx.pause(page)
  return true
}
async function discover(ctx, page) {
  let snap = await page.evaluate(inventory)
  if (snap.popup) return { snap, path: [] }
  const actions = ['size', 'geometry', 'open', 'menu'].flatMap((kind) =>
    snap.actions.filter((a) => a.kind === kind).slice(0, 2)
  )
  for (const first of actions.slice(0, 5)) {
    try {
      if (!(await act(ctx, page, first))) continue
      snap = await page.evaluate(inventory)
      if (snap.popup) return { snap, path: [first] }
      const second = snap.actions.find((a) => a.kind === 'size')
      if (second && (await act(ctx, page, second))) {
        snap = await page.evaluate(inventory)
        if (snap.popup) return { snap, path: [first, second] }
      }
      await page.keyboard.press('Escape')
      await ctx.pause(page, 60)
    } catch {
      if (page.isClosed()) throw Error('closed')
    }
  }
  return { snap: await page.evaluate(inventory), path: [] }
}
function directions(path) {
  return path.length
    ? 'Открыть по цепочке ' + path.map((a) => a.selector).join(' → ') + '. '
    : 'Открыть страницу. '
}

async function focusTest(ctx, page, { snap, path }, out) {
  if (!snap.modal) return
  const box = page.locator(snap.popup)
  const trace = out.details
  trace.openers = path
  const state = () =>
    box.evaluate((el) => {
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement) return 'none'
      if (el.contains(active)) return 'inside'
      if (active.closest('[aria-modal=true],dialog:modal')) return 'nested'
      return 'outside'
    })
  trace.initial = await state()

  if (trace.initial !== 'inside') {
    const first = box
      .locator('button:visible,input:visible,select:visible,textarea:visible,[tabindex="0"]:visible')
      .first()
    if (await first.count()) await first.focus({ timeout: 500 })
  }
  const start = await page.evaluateHandle(() => document.activeElement)
  let escaped
  for (const key of ['Shift+Tab', 'Tab']) {
    if (key === 'Tab') await page.evaluate((n) => n?.focus(), start)
    for (let i = 1; i <= 16; i++) {
      await page.keyboard.press(key)
      await ctx.pause(page, 24)
      if (!(await box.isVisible())) return
      const position = await state()
      if (position === 'nested') return
      trace[key] = i
      if (position === 'outside') {
        escaped = { key, i }
        break
      }
      if (i > 1 && (await page.evaluate((n) => n === document.activeElement, start))) break
    }
    if (escaped) break
  }
  if (escaped) {
    trace.leak = escaped
    trace.background = await page.evaluate(() => {
      const path = []
      for (let e = document.activeElement; e?.parentElement; e = e.parentElement)
        path.unshift(':nth-child(' + (Array.prototype.indexOf.call(e.parentElement.children, e) + 1) + ')')
      return 'html > ' + path.join(' > ')
    })
    trace.evidence = await ctx.shot(page, 'dialog-focus')
    out.findings.push({
      code: 'MODAL_FOCUS_ESCAPE',
      level: 'error',
      selector: snap.popup,
      message:
        'При открытом модальном окне фокус переходит на фон. Клавиша ' +
        escaped.key +
        ', нажатий — ' +
        escaped.i +
        '.',
      steps:
        directions(path) +
        'Внутри окна нажимать ' +
        escaped.key +
        ' до ухода фокуса на фон. Проверить document.activeElement. Действия на фоне не запускались.',
      fix: 'Ограничить переходы Tab и Shift+Tab рамками окна, сделать фон inert и восстановить фокус при закрытии.',
    })
    await page.evaluate((n) => n?.focus(), start)
  }
  await page.keyboard.press('Escape')
  await ctx.pause(page, 240)
  trace.escapeDismissed = !(await box.isVisible())
  if (trace.escapeDismissed && path.length) {
    trace.focusReturned = await page
      .locator(path[0].selector)
      .evaluate((e) => e === document.activeElement)
      .catch(() => null)
  }
  if (
    !trace.escapeDismissed &&
    !escaped &&
    (await box.locator('[aria-label="Close" i],[aria-label="Закрыть" i]').count())
  )
    out.findings.push({
      code: 'MODAL_ESCAPE_IGNORED',
      level: 'warning',
      selector: snap.popup,
      message: 'У окна есть кнопка закрытия, но Escape оставил окно открытым.',
      steps:
        directions(path) + 'Перевести фокус в окно и нажать Escape. Проверить, ожидается ли запрет закрытия.',
      fix: 'Если это не обязательный шаг, добавить обработку Escape и возвращать фокус на исходный элемент.',
    })
  await start.dispose()
  out.tested++
}

function cases(field) {
  const { min, max, step, axis } = field
  const valid = [min, max, axis ? 64 : 1, 1, 0].find(
    (v) =>
      v !== null &&
      (min === null || v >= min) &&
      (max === null || v <= max) &&
      (!axis || v > 0) &&
      v >= (axis ? 0 : -512) &&
      v <= 512
  )
  if (valid === undefined) return []
  const candidates = [valid, 0, -1, min !== null ? min - step : null, max !== null ? max + step : null]
  // Keep the entire run below 12 disposable pages (one initial, 2 × 5 samples).
  const numeric = [...new Set(candidates)].filter(
    (v) => v !== null && Number.isFinite(v) && Math.abs(v) <= 2048
  )
  return numeric.length < 5 ? [...numeric, ''] : numeric
}
function badResult() {
  return [...document.querySelectorAll('output,[role=status],[aria-live],td')]
    .slice(0, 250)
    .some(
      (el) =>
        el.getBoundingClientRect().width &&
        getComputedStyle(el).visibility === 'visible' &&
        /^(?:NaN|[-+]?Infinity)(?:$|\s*(?:%|px|×|x))/i.test((el.innerText || '').trim())
    )
}
async function sample(ctx, flow, field, value) {
  const page = await ctx.fresh()
  for (const a of flow.path) if (!(await act(ctx, page, a))) return
  const snap = await page.evaluate(inventory)
  const here = snap.numbers.find(
    (x) => x.selector === field.selector && x.axis === field.axis && x.percent === field.percent
  )
  if (!here || snap.popup !== flow.snap.popup) return
  const input = page.locator(field.selector)
  if (!(await ctx.safe(input))) return
  let errors = 0
  const invalidBefore = await page.evaluate(badResult)
  page.on('pageerror', () => errors++)
  await input.fill(String(value), { timeout: 800 })
  await input.blur({ timeout: 600 })
  await ctx.pause(page, 210)
  const data = await input
    .evaluate((e) => ({ invalid: !e.validity.valid || e.getAttribute('aria-invalid') === 'true' }))
    .catch(() => null)
  const result = { value, invalid: data?.invalid ?? null }
  if (!invalidBefore && (await page.evaluate(badResult))) result.nonFinite = true
  const btn = snap.actions.find((a) => a.kind === 'apply')
  const invalidDimensions = !!field.axis && value !== '' && value <= 0
  if (
    data &&
    !data.invalid &&
    snap.sizeDialog &&
    field.axis &&
    btn &&
    value !== '' &&
    value <= 512 &&
    !(await page.locator('[role=alert]:visible,[aria-invalid=true]:visible').count()) &&
    (await page.locator(btn.selector).isEnabled({ timeout: 400 }))
  ) {
    if (invalidDimensions)
      result.before = await ctx.shot(
        page,
        'bound-' + (field.percent ? 'pct' : 'px') + '-' + value + '-before'
      )
    const applied = await act(ctx, page, btn)
    if (applied) {
      await ctx.pause(page, 340)
      const now = await page.evaluate(inventory)
      result.closed = !now.popup
      if (result.closed)
        for (const pair of now.pairs) {
          const old = snap.pairs.find(
            (x) => x.selector === pair.selector && x[field.axis] !== pair[field.axis]
          )
          if (old) {
            result.size = [pair.width, pair.height]
            break
          }
        }
    }
  }
  result.exceptions = errors
  if (errors || result.nonFinite || (invalidDimensions && result.closed))
    result.after = await ctx.shot(
      page,
      'bound-' + (field.percent ? 'pct' : 'px') + '-' + (value === '' ? 'empty' : value) + '-after'
    )
  return result
}

async function boundsTest(ctx, flow, out) {
  const pool = flow.snap.numbers
  const first = pool.find((x) => x.axis && !x.percent) || pool[0]
  if (!first) return
  const other =
    pool.find((x) => x.axis === first.axis && x.percent !== first.percent) || pool.find((x) => x !== first)
  out.details.fields = []
  for (const field of [first, other].filter(Boolean)) {
    const results = []
    const { selector, nativeLargeRejected, largeSanitized, malformedSanitized } = field
    out.details.fields.push({
      selector,
      axis: field.axis,
      percent: field.percent,
      nativeLargeRejected,
      largeSanitized,
      malformedSanitized,
      results,
    })
    for (const v of cases(field)) {
      try {
        const r = await sample(ctx, flow, field, v)
        if (!r) break
        results.push(r)
      } catch {
        out.details.incomplete = true
        break
      }
    }
    const [control, ...probes] = results
    if (!control || !probes.length || control.exceptions || control.nonFinite || control.invalid !== false)
      continue
    out.tested += probes.length
    const crash = probes.find((p) => p.exceptions || p.nonFinite)
    if (crash) {
      const action = crash.value === '' ? 'Очистить поле' : 'Ввести ' + crash.value
      out.findings.push({
        code: crash.exceptions ? 'BOUNDARY_EXCEPTION' : 'NONFINITE_OUTPUT',
        level: 'error',
        selector,
        message:
          (crash.exceptions
            ? 'При изменении поля возникло исключение.'
            : 'После изменения поля на экране появился NaN или Infinity.') +
          ' При контрольном вводе сбоя нет.',
        steps:
          directions(flow.path) +
          action +
          ' и убрать фокус. Сравнить с контрольным вводом ' +
          control.value +
          '.',
        fix: 'До пересчёта проверить диапазон и показать сообщение у поля. Оставить последнее корректное состояние.',
      })
    }
    if (!control.closed || !control.size || !field.axis) continue
    const collapsed = probes.filter(
      (p) => p.value !== '' && p.value <= 0 && p.closed && p.size?.[field.axis === 'width' ? 0 : 1] === 1
    )
    if (collapsed.length && !out.findings.some((f) => f.code === 'NONPOSITIVE_SIZE_APPLIED')) {
      const bad = collapsed.at(-1)
      out.findings.push({
        code: 'NONPOSITIVE_SIZE_APPLIED',
        level: 'warning',
        selector,
        message:
          'Применён неположительный размер (' +
          collapsed.map((x) => x.value).join(', ') +
          '). После закрытия окна видимый размер — ' +
          bad.size.join(' × ') +
          '.',
        steps:
          directions(flow.path) +
          'Ввести ' +
          bad.value +
          (field.percent ? ' %' : '') +
          ' и подтвердить размер. Сравнить с контрольным вводом ' +
          control.value +
          '.',
        fix: 'Проверить значение до пересчёта. Если размер должен быть положительным, показать ошибку и сохранить прежнее состояние.',
      })
    }
  }
}

export async function probeDialogs(ctx) {
  const dialogs = { tested: 0, findings: [], details: {} },
    bounds = { tested: 0, findings: [], details: {} }
  const page = await ctx.fresh()
  const flow = await discover(ctx, page)
  if (flow.snap.popup) {
    try {
      await focusTest(ctx, page, flow, dialogs)
    } catch {
      dialogs.details.incomplete = true
    }
  }
  await boundsTest(ctx, flow, bounds)
  return { dialogs, bounds }
}
