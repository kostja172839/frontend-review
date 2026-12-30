// Discover a local, reversible workflow by semantics. No application selectors,
// arbitrary button sweeps, form submission, clipboard access, or UI text in reports.
const headers = ['Category', 'Metric']
const labels = ['Azurewood', 'Birchford', 'Cedarwick']
const rows = [headers, ...labels.map((v, i) => [v, [13, 29, 42][i]])]

function discover({ kind, header, labels }) {
  const clean = (s) => (s || '').trim().replace(/\s+/g, ' ')
  const text = (el) => clean(el.innerText || el.textContent)
  const name = (el) =>
    clean(
      el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || el.title || text(el)
    )
  const visible = (el) => {
    const b = el.getBoundingClientRect()
    return (
      b.width &&
      b.height &&
      b.right > 0 &&
      b.left < innerWidth &&
      getComputedStyle(el).visibility === 'visible' &&
      !el.closest('iframe,[hidden],[inert],[aria-hidden=true i],[aria-disabled=true i],:disabled') &&
      (!el.checkVisibility || el.checkVisibility({ opacityProperty: true }))
    )
  }
  const describe = (el) => {
    const parts = []
    for (let n = el; n.parentElement; n = n.parentElement)
      parts.unshift(':nth-child(' + (Array.prototype.indexOf.call(n.parentElement.children, n) + 1) + ')')
    const focusable = 'button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])'
    return {
      selector: 'html > ' + parts.join(' > '),
      keyboard: el.tabIndex >= 0 || !!el.closest(focusable) || !!el.querySelector(focusable),
    }
  }
  const choose = (selector, accept) => {
    for (const el of [...document.querySelectorAll(selector)].slice(0, 900)) {
      if (!visible(el) || el.closest('a[href],[download],[formaction],[contenteditable=true]')) continue
      const result = accept(el)
      if (result) return { ...describe(el), ...result }
    }
    return null
  }
  if (kind === 'output') {
    for (const svg of document.querySelectorAll('svg')) {
      if (visible(svg) && labels.filter((s) => svg.textContent.includes(s)).length >= 2) return describe(svg)
    }
    return null
  }
  if (kind === 'parsed') {
    const seen = new Set()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      if (!node.parentElement || node.parentElement.closest('textarea,input,script,style,svg')) continue
      for (const label of labels)
        if (node.data.includes(label) && visible(node.parentElement)) seen.add(label)
      if (seen.size === labels.length) return true
    }
    return false
  }
  if (kind === 'csv')
    return choose('textarea', (el) => {
      if (el.value || el.readOnly || (el.maxLength >= 0 && el.maxLength < 64)) return
      const format = /\b(?:csv|tsv|tabular data|delimited text)\b|табличн(?:ые|ых) данн/iu
      const label = name(el)
      if (label && !format.test(label) && !/paste|data|встав|данн/iu.test(label)) return
      let context = label
      for (let n = el.parentElement, i = 0; n && i < 6 && !format.test(context); i++, n = n.parentElement) {
        const t = text(n)
        if (t.length > 1100 || n.querySelectorAll('textarea').length > 1) break
        context += ' ' + t
      }
      return format.test(context) && { tsv: /\btsv\b/i.test(context) && !/\bcsv\b/i.test(context) }
    })
  if (kind === 'filter')
    return choose(
      'input[type=search],input[type=text],input:not([type])',
      (el) =>
        !el.value &&
        !el.readOnly &&
        (el.type === 'search' || /^(filter|search|фильтр|поиск|найти)(?:\s|…|\.|$)/iu.test(name(el)))
    )
  if (kind === 'slider')
    return choose(
      '[role=slider],input[type=range]',
      (el) =>
        el.tabIndex >= 0 &&
        /^(zoom|opacity|transparency|size|brightness|contrast|масштаб|яркость|прозрачность|размер)$/iu.test(
          name(el)
        )
    )
  if (kind === 'source') return choose('[draggable=true]', (el) => text(el) === header)
  if (kind === 'target')
    return choose('div,span,li,section,[aria-dropeffect]', (el) => {
      if (el.closest('[draggable=true],button,form')) return
      const hint = name(el)
      return (
        /^(?:(?:drop|drag)(?:\s+\w+){0,4}\s+here|перетащите(?:\s+\S+){0,4}\s+сюда)[.…]?$/iu.test(hint) &&
        !el.querySelector('button,input,select,[draggable=true]')
      )
    })
  const exact =
    kind === 'chart'
      ? /^(?:(?:vertical |horizontal )?(?:bar|column|pie|line|donut|doughnut) (?:chart|graph)|(?:столбчатая|круговая|линейная) диаграмма)$/iu
      : /^(?:(?:paste|enter|edit)\s+(?:your\s+)?(?:data|csv|tsv)|вставить (?:данные|csv|tsv))$/iu
  for (const el of [
    ...document.querySelectorAll(
      'button,[role=button],[role=tab],[role=radio],h1,h2,h3,h4,h5,h6,div,span,li'
    ),
  ].slice(0, 1200)) {
    if (el.childElementCount > 4 || !exact.test(name(el)) || !visible(el)) continue
    const native = el.closest('button,[role=button],[role=tab],[role=radio],[tabindex]')
    let owner = native || el
    if (!native) {
      if (getComputedStyle(el).cursor !== 'pointer') continue
      while (
        owner.parentElement &&
        getComputedStyle(owner.parentElement).cursor === 'pointer' &&
        text(owner.parentElement).length <= 100
      )
        owner = owner.parentElement
    }
    if (
      owner.closest('a[href],[download],form,[formaction],[contenteditable=true]') ||
      (owner.hasAttribute('data-action') &&
        !/^(?:select|choose|switch|toggle|show|view|preview|open)(?:[-_](?:tab|graph|chart|panel))?$/i.test(
          owner.getAttribute('data-action')
        )) ||
      owner.querySelector('button,a[href],input,select') ||
      text(owner).length > 100 ||
      (native && !exact.test(name(native)))
    )
      continue
    return { ...describe(owner), click: describe(el).selector }
  }
  return null
}

async function observe(page, kind, header) {
  return page.evaluate(discover, { kind, header, labels })
}
async function waitFor(ctx, page, kind) {
  for (let n = 0; n < 8; n++) {
    await ctx.pause(page, 180)
    const result = await observe(page, kind)
    if (result) return result
  }
}
async function activate(ctx, page, action) {
  if (!action) return false
  const owner = page.locator(action.selector),
    el = page.locator(action.click)
  if (!(await ctx.safe(owner)) || !(await ctx.safe(el))) return false
  await el.click({ timeout: 1100 })
  await ctx.pause(page)
  return true
}
async function tabular(ctx, page, field, result) {
  const { details, findings } = result
  const csv = rows.map((r) => r.join(field.tsv ? '\t' : ',')).join('\n')
  details.flow = 'table'
  details.input = field.selector
  details.format = field.tsv ? 'TSV' : 'CSV'
  const submit = page.locator(field.selector)
  if (!(await ctx.safe(submit))) return
  await submit.fill(csv, { timeout: 1100 })
  details.actions.push('fill')
  const parsed = await waitFor(ctx, page, 'parsed')
  const chart = await observe(page, 'chart')
  if (parsed) {
    details.actions.push('parsed')
    result.tested++
  }
  if (await activate(ctx, page, chart)) {
    details.chart = chart.selector
    details.actions.push('select-chart')
    await ctx.pause(page, 240)
  }
  let svg = await observe(page, 'output')
  const pairs = (details.pairs = [])
  for (const header of headers) {
    const from = await observe(page, 'source', header)
    const to = await observe(page, 'target')
    if (!from || !to) break
    const src = page.locator(from.selector),
      dest = page.locator(to.selector)
    if (!(await ctx.safe(src)) || !(await ctx.safe(dest))) break
    await src.evaluate((n) => n.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await ctx.pause(page)
    await src.dragTo(dest, { timeout: 1500 })
    pairs.push({
      field: header,
      source: from.selector,
      target: to.selector,
      keyboard: from.keyboard || to.keyboard,
    })
    details.actions.push('drag')
    await ctx.pause(page, 350)
  }
  if (pairs.length || !svg) svg = await waitFor(ctx, page, 'output')
  if (!svg) return
  details.output = svg.selector
  details.actions.push('svg-labels')
  result.tested++
  await page
    .locator(svg.selector)
    .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  details.evidence = await ctx.shot(page, 'journey-chart')
  const drag = pairs.find((pair) => !pair.keyboard)
  if ((details.chart && !chart.keyboard) || drag) {
    const points = [
      details.chart && !chart.keyboard && 'карточка диаграммы',
      drag && 'область перетаскивания',
    ].filter(Boolean)
    findings.push({
      code: 'JOURNEY_POINTER_PATH',
      level: 'warning',
      selector: details.chart && !chart.keyboard ? chart.selector : drag.source,
      message: 'График построен. Вне порядка Tab остались элементы сценария — ' + points.join(', ') + '.',
      steps:
        'Вставить ' +
        details.format +
        ' с колонками Category и Metric, выбрать диаграмму, назначить поля. Повторить с Tab и Enter.',
      fix: 'Дать карточке семантику кнопки. Проверить наличие клавиатурного способа назначения полей, например через список.',
    })
  }
}

async function reversible(ctx, page, result) {
  const { details } = result
  const filter = await observe(page, 'filter')
  const control = filter || (await observe(page, 'slider'))
  if (!control) return
  const field = page.locator(control.selector)
  if (!(await ctx.safe(field))) return
  details.input = control.selector
  if (filter) {
    details.flow = 'filter'
    const size = () =>
      page.locator('tbody tr:visible,[role=option]:visible,[role=listitem]:visible,li:visible').count()
    const before = await size()
    await field.fill('frSample972', { timeout: 1000 })
    await ctx.pause(page, 500)
    const after = await size()
    await field.fill('', { timeout: 1000 })
    await ctx.pause(page, 500)
    details.rows = [before, after, await size()]
    details.actions.push('filter', 'restore')
    if (before !== after && details.rows[2] === before) result.tested++
  } else {
    details.flow = 'slider'
    const value = () => field.evaluate((n) => n.getAttribute('aria-valuenow') ?? n.value)
    const before = await value()
    if (before == null) return
    for (const direction of ['Right', 'Left']) {
      const key = (d) => field.press('Arrow' + d, { timeout: 800 })
      await key(direction)
      await ctx.pause(page)
      if ((await value()) === before) continue
      details.actions.push('slider-key')
      await key(direction === 'Left' ? 'Right' : 'Left')
      await ctx.pause(page)
      details.restored = (await value()) === before
      if (details.restored) result.tested++
      break
    }
  }
}
export async function probeJourney(ctx) {
  const journey = { tested: 0, findings: [], details: { actions: [] } }
  const page = await ctx.fresh()
  try {
    let csv = await observe(page, 'csv')
    if (!csv && (await activate(ctx, page, await observe(page, 'paste')))) {
      journey.details.actions.push('open-paste')
      csv = await observe(page, 'csv')
    }
    if (csv) await tabular(ctx, page, csv, journey)
    else await reversible(ctx, page, journey)
  } catch (e) {
    journey.details.interrupted = true
    if (process.env.FR_BUILD_DEBUG === '1') console.error(e)
  }
  return { journey }
}
