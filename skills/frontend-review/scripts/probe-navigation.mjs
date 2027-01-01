// Separate mobile pass. Probe only positively identified menu buttons, in fresh
// contexts. Both panel and collision signals require new visible controls.
function inventory() {
  const clean = (s) => (s || '').toLowerCase().trim().replace(/\s+/g, ' ')
  const path = (el) => {
    const parts = []
    for (let n = el; n.parentElement; n = n.parentElement)
      parts.unshift(':nth-child(' + (Array.prototype.indexOf.call(n.parentElement.children, n) + 1) + ')')
    return 'html > ' + parts.join(' > ')
  }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return (
      r.width > 2 &&
      r.height > 2 &&
      r.left < innerWidth &&
      r.right > 0 &&
      r.top < innerHeight &&
      r.bottom > 0 &&
      !el.closest('[hidden],[inert],[aria-hidden=true i]') &&
      getComputedStyle(el).visibility === 'visible' &&
      (!el.checkVisibility || el.checkVisibility({ opacityProperty: true }))
    )
  }
  const button = (el) =>
    !el.form &&
    !el.closest('form,a,[href],[formaction],[download],[contenteditable=true],[aria-disabled=true]') &&
    !el.matches(':disabled,[type=submit i],[type=reset i],[commandfor]') &&
    !el.querySelector('a,button,input,textarea,select') &&
    !/\b(location|window\.open|history|fetch|submit|delete|pay|send|publish)\b/i.test(
      el.getAttribute('onclick') || ''
    )
  const name = (el) =>
    clean(
      el.getAttribute('aria-label') ||
        (el.getAttribute('aria-labelledby') || '')
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText || '')
          .join(' ')
          .trim() ||
        el.innerText ||
        el.title
    )
  const modal = [
    ...document.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'),
  ].find(visible)
  if (modal) {
    const text = clean(modal.innerText)
    const welcome = /welcome|screen size|small screen|bigger screen|добро пожаловать|размер экрана/iu
    const consent =
      /cookie|consent|agree|accept|terms|privacy|permission|confirm|delete|sign in|sign up|согла|услови|куки|подтверд|удал|разреш/iu
    const close =
      welcome.test(text) &&
      !consent.test(text) &&
      !modal.querySelector('form,input,textarea,select') &&
      [...modal.querySelectorAll('button')].find(
        (el) =>
          visible(el) &&
          button(el) &&
          /^(?:[×✕✖x]\s*)?(?:close|закрыть)$|^[×✕✖x]$/iu.test(name(el)) &&
          /^(?:[×✕✖x]\s*)?(?:close|закрыть)?$/iu.test(clean(el.innerText))
      )
    return { blocked: true, close: close ? path(close) : null }
  }
  const menuName =
    /^(?:(?:open|toggle|show) )?(?:(?:main|navigation|mobile|primary|side) )?(?:menu|navigation|sidebar)$|^(?:(?:открыть|показать) )?(?:главное )?(?:меню|навигация)$/iu
  const menus = [...document.querySelectorAll('button,[role=button]')]
    .filter(
      (el) =>
        visible(el) &&
        button(el) &&
        menuName.test(name(el)) &&
        el.getAttribute('aria-expanded') !== 'true' &&
        (!clean(el.innerText) || menuName.test(clean(el.innerText)) || /^[☰≡]$/.test(clean(el.innerText)))
    )
    .map((el) => ({
      selector: path(el),
      label: name(el),
      unlabeled: !el.hasAttribute('aria-expanded') && !el.hasAttribute('aria-controls'),
    }))
  const controls = [
    ...document.querySelectorAll(
      'button,a,input,select,[role=slider],[role=button],[role=menuitem],[role=tab],[tabindex],[title]'
    ),
  ]
    .slice(0, 900)
    .filter(visible)
    .map(path)
  function lines(el) {
    const values = [],
      walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      if (!node.data.trim() || !visible(node.parentElement)) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) if (rect.height >= 8 && rect.width >= 6) values.push(rect)
    }
    return values
  }
  const headings = [...document.querySelectorAll('h1,h2,[role=heading]')]
    .filter((el) => visible(el) && !el.closest('nav,[role=navigation],[role=menu],[role=menubar]'))
    .slice(0, 8)
    .map((el) => [el, lines(el)])
  const clips = [],
    hiddenRows = [],
    overlaps = []
  const links = [...document.querySelectorAll('a,button,[role=menuitem]')]
    .filter((el) => visible(el) && el.closest('nav,[role=navigation],[role=menu],[role=menubar]'))
    .slice(0, 60)
  for (const link of links) {
    const container = link.closest('nav,[role=navigation],[role=menu],[role=menubar]')
    for (const r of lines(link)) {
      // A newly expanded menu can expose a full DOM item but clip all
      // its text vertically. A scrollable ancestor can still reveal it.
      for (let p = link.parentElement; p; p = p.parentElement) {
        const css = getComputedStyle(p)
        if (css.display === 'contents') continue
        if (/^(auto|scroll)$/.test(css.overflowY) && p.scrollHeight > p.clientHeight) break
        const rect = p.getBoundingClientRect()
        if (/^(clip|hidden)$/.test(css.overflowY) && (r.top >= rect.bottom || r.bottom <= rect.top)) {
          // Padding may remain inside the panel while the words are entirely hidden.
          if (!link.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))
            hiddenRows.push({selector:path(link), pixels: Math.round(r.height)})
          break
        }
        if (p === container) break
      }
      for (let n = link; n; n = n.parentElement) {
        const rect = n.getBoundingClientRect()
        const amount = Math.max(r.right - rect.right, rect.left - r.left)
        if (
          amount > 2 &&
          /^(hidden|clip)$/.test(getComputedStyle(n).overflowX) &&
          getComputedStyle(n).textOverflow !== 'ellipsis' &&
          !n.closest('[title]')
        ) {
          clips.push({ selector: path(link), pixels: Math.round(amount) })
          break
        }
        if (n === container) break
      }
      for (const [heading, boxes] of headings)
        for (const box of boxes) {
          const x = Math.max(r.left, box.left, 0),
            y = Math.max(r.top, box.top, 0)
          const w = Math.min(r.right, box.right, innerWidth) - x,
            h = Math.min(r.bottom, box.bottom, innerHeight) - y
          if (w < 7 || h < 5) continue
          const hits = document.elementsFromPoint(x + w / 2, y + h / 2)
          const top = hits.findIndex((n) => link.contains(n)),
            bottom = hits.findIndex((n) => heading.contains(n))
          if (top !== 0 || bottom < 1) continue
          const transparent = hits.slice(0, bottom).every((n) => {
            const s = getComputedStyle(n)
            return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.backgroundImage === 'none'
          })
          if (transparent)
            overlaps.push({
              selector: path(link),
              heading: path(heading),
              width: Math.round(w),
              height: Math.round(h),
            })
        }
    }
  }
  return { menus, controls, clips, hiddenRows, overlaps, links: links.length }
}

async function start(ctx, details) {
  const page = await ctx.fresh()
  let state = await page.evaluate(inventory)
  const via = []
  if (state.close) {
    const close = page.locator(state.close)
    if (await ctx.safe(close)) {
      await close.click({ timeout: 800 })
      via.push({ kind: 'dismiss', selector: state.close })
      await ctx.pause(page, 470)
      state = await page.evaluate(inventory)
      if (!state.blocked) details.dismissed = true
    }
  }
  return { page, state, via }
}

export async function probeNavigation(ctx) {
  const details = { dismissed: false, opened: 0, panels: [] }
  const navigation = { tested: 0, findings: [], details }
  const { findings } = navigation
  const opened = []
  const warning = (code, selector, message, steps, fix) =>
    findings.push({ level: 'warning', code, selector, message, steps, fix })
  const steps = 'Открыть узкий экран. '
  let { page, state, via } = await start(ctx, details)
  if (state.blocked) return { navigation }
  if (details.dismissed) await ctx.observe?.(page, via)
  if (state.links) navigation.tested++
  if (state.clips.length) {
    details.clipped = state.clips.slice(0, 10)
    const most = state.clips.reduce((a, b) => (a.pixels > b.pixels ? a : b))
    warning(
      'MOBILE_MENU_CLIPPED',
      most.selector,
      'Текст пункта меню выходит за обрезающую границу на ' + most.pixels + ' px.',
      steps + 'Проверить видимость всех букв в меню.',
      'Разрешить перенос или переместить часть пунктов в раскрываемое меню.'
    )
    details.evidence = await ctx.shot(page, 'menu-clipped')
  }
  const candidates = state.menus.slice(0, 3)
  details.limited = state.menus.length > candidates.length
  for (const [index, menu] of candidates.entries()) {
    try {
      if (index) ({ page, state, via } = await start(ctx, details))
      const target = state.menus?.find((m) => m.selector === menu.selector && m.label === menu.label)
      if (!target) continue
      const trigger = page.locator(target.selector)
      if (!(await ctx.safe(trigger))) continue
      await trigger.click({ timeout: 900 })
      await ctx.pause(page, 490)
      const after = await page.evaluate(inventory)
      if (after.blocked) continue
      const added = after.controls.filter((s) => !state.controls.includes(s) && s !== target.selector)
      if (!added.length) continue
      details.opened++
      navigation.tested++
      await ctx.observe?.(page, [...via, { kind: 'menu', selector: target.selector, caption: target.label }])
      const evidence = await ctx.shot(page, 'menu-open-' + (index + 1))
      details.panels.push({ selector: target.selector, added: added.length, evidence })
      const firstFinding = findings.length
      const cut = after.clips.find(row => added.includes(row.selector))
      if (cut && !details.openClip) {
        details.openClip = cut
        warning(
          'MOBILE_MENU_CLIPPED',
          cut.selector,
          'После раскрытия меню текст пункта выходит за границу на ' + cut.pixels + ' px.',
          steps + 'Раскрыть меню и проверить видимость всей подписи.',
          'Увеличьте ширину пункта или разрешите перенос текста.'
        )
      }
      const hidden = after.hiddenRows.find(row => added.includes(row.selector))
      if (hidden && !details.hiddenRow) {
        details.hiddenRow = hidden
        warning(
          'MOBILE_MENU_CLIPPED',
          hidden.selector,
          'Текст нового пункта целиком за вертикальной границей раскрытого меню.',
          steps + 'Раскрыть меню и проверить видимость нижних пунктов.',
          'Уберите фиксированную высоту или разрешите вертикальную прокрутку внутри меню.'
        )
      }
      const collision = after.overlaps.find((item) => added.includes(item.selector))
      if (collision && !details.collision) {
        details.collision = collision
        warning(
          'MOBILE_MENU_OVERLAP',
          collision.selector,
          'Текст раскрытого меню накладывается на заголовок. Пересечение текстовых областей ' +
            collision.width +
            ' × ' +
            collision.height +
            ' px.',
          steps + 'Раскрыть меню и сравнить подпись пункта с заголовком под ним.',
          'Дать раскрытой области непрозрачный фон и достаточную высоту или сдвинуть контент вниз.'
        )
      }
      if (evidence) for (const f of findings.slice(firstFinding)) f.capture = evidence
      if (!target.unlabeled || !after.menus.some((m) => m.selector === target.selector && m.unlabeled))
        continue
      const prior = opened.find((o) => o.label === target.label && !o.added.some((s) => added.includes(s)))
      if (prior && !details.duplicates) {
        details.duplicates = [prior.selector, target.selector]
        warning(
          'MOBILE_MENU_AMBIGUOUS',
          target.selector,
          'Кнопки с одинаковым доступным именем открывают разные группы элементов. Нет aria-controls и aria-expanded.',
          steps + 'По очереди открыть две одноимённые панели и сравнить доступные имена и состояние кнопок.',
          'Различить имена кнопок по назначению, связать их с панелями через aria-controls и обновлять aria-expanded.'
        )
      }
      opened.push({ ...target, added })
    } catch {
      details.interrupted = true
    }
  }
  return { navigation }
}
