// Runtime-only action names. Only counts, mechanism identifiers and structural
// selectors cross into the report. Never inject page labels back into selectors.
function inventory(interactive) {
  const selector = (el) => {
    const path = []
    for (let n = el; n?.parentElement; n = n.parentElement)
      path.unshift(':nth-child(' + (Array.prototype.indexOf.call(n.parentElement.children, n) + 1) + ')')
    return 'html > ' + path.join(' > ')
  }
  const visible = (el) => {
    if (!el?.isConnected || el.closest('[hidden],[inert],[aria-hidden=true i]')) return false
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height || box.right <= 0 || box.left >= innerWidth) return false
    if (getComputedStyle(el).visibility !== 'visible') return false
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, checkOpacity: true })) return false
    // Allow vertically scrollable lists, but exclude translated drawers, clipped
    // panels and off-screen fixed overlays (getClientRects alone includes them).
    let vertical = box
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      const css = getComputedStyle(p)
      if (css.display === 'contents') continue
      if (css.opacity === '0') return false
      if (css.transform !== 'none' || css.translate !== 'none' || css.position === 'fixed') {
        const r = p.getBoundingClientRect()
        if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false
      }
      if (p === el) continue
      if (/^(hidden|clip)$/.test(css.overflowX)) {
        const r = p.getBoundingClientRect()
        if (box.left >= r.right || box.right <= r.left) return false
      }
      if (/^(hidden|clip)$/.test(css.overflowY)) {
        const r = p.getBoundingClientRect()
        if (vertical.top >= r.bottom || vertical.bottom <= r.top) return false
      }
      if (/^(auto|scroll)$/.test(css.overflowY) && p.scrollHeight > p.clientHeight)
        vertical = p.getBoundingClientRect()
    }
    return true
  }
  const norm = (s) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase()
  const byId = (el) =>
    (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || '')
      .join(' ')
  const label = (el) => norm(el.getAttribute('aria-label') || el.title || byId(el))
  const actionQuery = 'button,a[href],select,input,[role=button],[role=menuitem]'
  function actions(root) {
    const found = []
    for (const el of root.querySelectorAll(actionQuery)) {
      if (!visible(el)) continue
      const explicit = norm(el.getAttribute('aria-label') || el.title)
      const text = el.matches('button,a,[role=button],[role=menuitem]') ? norm(el.innerText) : ''
      const referenced = norm(byId(el))
      const name = explicit || referenced || (text.length <= 60 ? text : '')
      if (!name) continue
      found.push({
        name,
        explicit: !!explicit,
        // Avoid treating a compound card, split badge or changing counter as a stable short label.
        simple:
          !!referenced ||
          (!!text &&
            [...el.childNodes].filter(
              (n) => (n.nodeType === 3 || n instanceof HTMLElement) && norm(n.textContent)
            ).length === 1),
        selector: selector(el),
        disabled: el.matches(':disabled,[aria-disabled=true i]'),
      })
      if (found.length === 200) break
    }
    return found
  }
  if (!interactive) return actions(document)

  const regions =
    'aside,dialog,nav,section,[role=menu],[role=navigation],[role=dialog],[role=region],[role=complementary],[popover]'
  const dangerous =
    /(?:delete|remove|publish|buy|checkout|order|pay|charge|purchase|transfer|sign[\s_-]*(?:in|out|up)|log[\s_-]*(?:in|out)|signoff|submit|confirm|accept|approve|authorize|subscribe|save|reset|clear|send|upload|download|discard|export|destroy|cancel|unsubscribe|erase|archive|close account|exit|disable|install|execute|удал|опублик|сохран|оплат|плат[её]ж|перевести|купить|оформ|заказ|отправ|подтверд|выйти|выход|войти|сброс|очист|отмен|загруз|скач|подпис|удал|принять|архив|закрыть сч[её]т|abmelden|löschen|supprimer|déconnexion|eliminar|cerrar sesión|删除|退出|支付)/iu
  const genericMenu =
    /^(?:(?:open|toggle|show) )?(?:(?:main|navigation|mobile|more|actions|options) )?(?:menu|navigation|filters|more|more options|more actions|sidebar|tools)$|^(?:(?:открыть|показать) )?(?:меню|навигация|фильтры|ещ[её]|дополнительные действия|панели|инструменты)$/iu
  const references = []
  let denied = false
  function guard(e) {
    denied = true
    if (e.cancelable) e.preventDefault()
    e.stopImmediatePropagation()
  }
  window.addEventListener('submit', guard, true)
  window.navigation?.addEventListener('navigate', guard, true)
  const unsafe = (el) => {
    if (!visible(el) || !(el instanceof HTMLElement)) return true
    if (
      el.form ||
      el.closest(
        'form,a,label,[href],[formaction],[form],[download],[aria-disabled=true i],[contenteditable=true]'
      )
    )
      return true
    if (el.matches(':disabled,[type=submit i],[type=reset i],[popovertargetaction=hide i],[commandfor]'))
      return true
    if (el.querySelector('input,button,select,textarea,a,[role=button]')) return true
    if (/\b(?:location|history|window\.open)\b/i.test(el.getAttribute('onclick') || '')) return true
    const signals = [label(el), byId(el), el.title, el.textContent, el.getAttribute('onclick')]
    return signals.some((s) => dangerous.test(norm(s)))
  }
  function classify(el) {
    if (el.hasAttribute('role') && !el.matches('[role=button]')) return
    if (
      el.matches('summary') &&
      el.parentElement?.matches('details') &&
      el.parentElement.querySelector('summary') === el
    )
      return { kind: 'details', target: el.parentElement }
    const pop = el.getAttribute('popovertarget')
    const controls = el.getAttribute('aria-controls')
    const expanded = el.getAttribute('aria-expanded')
    const name = label(el) || norm(el.innerText)
    const popup = /^(menu|true)$/.test(el.getAttribute('aria-haspopup'))
    if (pop) {
      const target = document.getElementById(pop)
      if (target?.hasAttribute('popover')) return { kind: 'popover', target }
    }
    if (controls && !/\s/.test(controls)) {
      const target = document.getElementById(controls)
      if (target && (target.matches(regions) || expanded != null || target.querySelector(actionQuery)))
        return { kind: 'aria-controls', target }
    }
    // A compact toolbar can drive a hidden sibling region even when its
    // developer forgot aria-controls. Require a unique matching heading/name.
    if (name.length >= 3 && name.length <= 48) {
      const group = el.parentElement
      const matches = [...(group?.parentElement?.children || [])].filter((p) => {
        if (!p.matches(regions) || p.contains(el) || !p.querySelector(actionQuery)) return false
        const title = label(p)
        return (
          title === name ||
          title.startsWith(name + ' ') ||
          norm(p.querySelector('h1,h2,h3,h4,[role=heading]')?.textContent) === name
        )
      })
      if (matches.length === 1) return { kind: 'named-region', target: matches[0] }
    }
    if (popup || (expanded != null && (genericMenu.test(name) || !!controls)))
      return { kind: popup ? 'aria-haspopup' : 'aria-expanded' }
    if (genericMenu.test(name)) {
      const menus = [...document.querySelectorAll('nav,[role=menu],[role=navigation]')]
      if (menus.length === 1 && !menus[0].contains(el)) return { kind: 'menu', target: menus[0] }
    }
  }
  function list({ parent, names }) {
    const root = parent == null ? document : references[parent].root
    const candidates = []
    let excluded = 0
    if (!root) return { candidates, excluded }
    for (const node of root.querySelectorAll('button,[role=button],summary')) {
      if (!visible(node) || node.getAttribute('aria-expanded') === 'true') continue
      const c = classify(node)
      if (!c) continue
      if (c.kind === 'details' ? c.target.open : visible(c.target)) continue
      if (unsafe(node)) {
        excluded++
        continue
      }
      if (
        parent != null &&
        c.kind === 'details' &&
        ![...c.target.querySelectorAll(actionQuery)].some((el) =>
          names.includes(label(el) || norm(el.textContent))
        )
      )
        continue
      const id = references.length
      references.push({ ...c, node, signature: node.outerHTML })
      candidates.push({ id, kind: c.kind, selector: selector(node) })
      if (candidates.length >= 10) break
    }
    return { candidates, excluded }
  }
  // Capture an object reference, not a mutable nth-child locator. Validate again
  // synchronously after scrolling and before dispatch. Do not retry on a new node.
  function toggle({ id, close }) {
    const ref = references[id],
      node = ref.node
    if (denied || !visible(node)) return false
    node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    const r = node.getBoundingClientRect()
    if (!node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) return false
    const current = classify(node)
    // Frameworks often add aria-controls only while the menu is mounted.
    const linkedAfterOpen =
      close && ref.root && current?.kind === 'aria-controls' && current.target === ref.root
    if (unsafe(node) || (!linkedAfterOpen && (ref.kind !== current?.kind || ref.target !== current.target)))
      return false
    if (close) {
      if (!ref.root || ref.name !== (label(node) || norm(node.innerText))) return false
      if (ref.kind === 'details' ? !ref.target.open : !visible(ref.root)) return false
    } else {
      if (node.outerHTML !== ref.signature || node.getAttribute('aria-expanded') === 'true') return false
      if (ref.kind === 'details' ? ref.target.open : visible(ref.target)) return false
      ref.name = label(node) || norm(node.innerText)
      ref.nextVisible = visible(node.nextElementSibling)
      ref.before = new Set([...document.querySelectorAll(regions)].filter(visible))
    }
    HTMLElement.prototype.click.call(node)
    return true
  }
  function overflow(root) {
    let excess = 0
    for (const el of [root, ...root.querySelectorAll(actionQuery)]) {
      if (
        el.closest('[hidden],[inert],[aria-hidden=true i]') ||
        getComputedStyle(el).visibility !== 'visible'
      )
        continue
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, checkOpacity: true })) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || (el !== root && r.left < innerWidth && r.right > 0)) continue
      const distance = Math.round(Math.max(-r.left, r.right - innerWidth))
      if (distance < 2) continue
      let scrollable = false
      for (let p = el; p; p = p.parentElement) {
        const css = getComputedStyle(p)
        if (
          p !== el &&
          /^(auto|scroll)$/.test(css.overflowX) &&
          p.scrollWidth > p.clientWidth &&
          r.left >= 0
        ) {
          scrollable = true
          break
        }
        if (css.position === 'fixed' || (p !== el && /^(hidden|clip)$/.test(css.overflowX))) break
        if (p === document.documentElement && r.left >= 0 && p.scrollWidth > innerWidth) scrollable = true
      }
      if (!scrollable) excess = Math.max(excess, distance)
    }
    return excess
  }
  function inspect(id) {
    if (denied) return { status: 'blocked' }
    const ref = references[id],
      { node, target } = ref
    let root = target
    if (!root) {
      const linked = document.getElementById(node.getAttribute('aria-controls') || '')
      const added = [...document.querySelectorAll(regions)].filter((el) => visible(el) && !ref.before.has(el))
      if (linked) root = linked
      else if (added.length === 1) root = added[0]
      else if (
        node.getAttribute('aria-expanded') === 'true' &&
        visible(node.nextElementSibling) &&
        !ref.nextVisible
      )
        root = node.nextElementSibling
    }
    if (!visible(root) || (ref.kind === 'details' && !root.open)) return { status: 'unchanged' }
    ref.root = root
    return { status: 'opened', actions: actions(root), overflowPx: overflow(root) }
  }
  return { list, toggle, inspect }
}

export const snapshotActions = (page) => page.evaluate(inventory, false)

export async function inspectMobile(page, desktop, mobile, capture, localAsset, observed = []) {
  // Keep the comparable explicit cohort. Also check plain links and buttons
  // alongside icon controls so one ARIA label cannot hide a missing text action.
  const labelled = desktop.some((a) => a.explicit)
  const required = new Map()
  const supplemental = new Map()
  for (const a of desktop)
    if ((!labelled || a.explicit) && !required.get(a.name)?.enabled)
      required.set(a.name, { selector: a.selector, enabled: !a.disabled })
  if (labelled)
    for (const a of desktop)
      if (!a.explicit && a.simple && !required.has(a.name) && !supplemental.get(a.name)?.enabled)
        supplemental.set(a.name, { selector: a.selector, enabled: !a.disabled })
  function match(actions) {
    for (const a of actions)
      for (const group of [required, supplemental])
        if (!a.disabled || !group.get(a.name)?.enabled) group.delete(a.name)
  }
  const details = {
    desktop: required.size,
    labels: labelled ? 'explicit' : 'text',
    initialMissing: 0,
    recovered: 0,
    remaining: 0,
    panels: [],
    limited: false,
    excluded: 0,
  }
  if (supplemental.size) details.textActions = { desktop: supplemental.size }
  match(mobile)
  details.initialMissing = required.size
  if (details.textActions) details.textActions.initialMissing = supplemental.size
  if (observed.length) {
    const before = required.size + supplemental.size
    match(observed)
    details.observed = before - required.size - supplemental.size
  }
  const finish = () => {
    details.remaining = required.size
    details.recovered = details.initialMissing - details.remaining
    if (details.textActions) {
      details.textActions.remaining = supplemental.size
      details.textActions.recovered = details.textActions.initialMissing - supplemental.size
    }
    return {
      details,
      missing: [...required.values(), ...supplemental.values()].map(({ selector }) => selector),
    }
  }
  // The caller disposes of this context as soon as the probes end. Freeze all
  // network access, including GET, mutations on isolated servers and new tabs.
  let blocked = false
  const context = page.context()
  const stop = () => {
    blocked = true
  }
  await context.route('**/*', (route) => {
    const file = localAsset?.(route.request())
    if (file) return route.fulfill({ path: file })
    stop()
    return route.abort()
  })
  context.on('page', (p) => {
    stop()
    p.close().catch(() => {})
  })
  page.on('framenavigated', stop)
  page.on('dialog', (d) => {
    stop()
    d.dismiss().catch(() => {})
  })
  page.on('pageerror', stop)
  const start = Date.now()
  // A drawer can clip its own actions even after every desktop label has a match.
  const done = () => blocked || details.panels.length >= 8 || Date.now() - start > 5500
  try {
    const probe = await page.evaluateHandle(inventory, true)
    async function explore(parent = null, parentNumber = null) {
      const { candidates, excluded } = await probe.evaluate((p, arg) => p.list(arg), {
        parent,
        names: [...required.keys(), ...supplemental.keys()],
      })
      details.excluded += excluded
      for (const { id, kind, selector } of candidates) {
        if (done()) {
          details.limited = true
          return
        }
        const panel = {
          kind,
          selector,
          status: 'unverified',
          recovered: 0,
          ...(parent != null ? { parent: parentNumber } : {}),
        }
        details.panels.push(panel)
        const toggle = (close) => probe.evaluate((p, arg) => p.toggle(arg), { id, close })
        if (!(await toggle(false))) continue
        await page.waitForTimeout(100)
        let result = await probe.evaluate((p, i) => p.inspect(i), id)
        if (!blocked && (result.status === 'unchanged' || !result.actions?.length || result.overflowPx)) {
          await page.waitForTimeout(230)
          result = await probe.evaluate((p, i) => p.inspect(i), id)
        }
        panel.status = blocked ? 'blocked' : result.status
        if (panel.status === 'blocked') {
          blocked = true
          return
        }
        if (panel.status !== 'opened') continue
        const count = required.size
        const textCount = supplemental.size
        match(result.actions)
        panel.recovered = count - required.size
        if (textCount > supplemental.size) panel.textRecovered = textCount - supplemental.size
        if (result.overflowPx) panel.overflowPx = result.overflowPx
        if (capture) panel.evidence = await capture(details.panels.length)
        if (parent == null && !done() && (required.size || supplemental.size))
          await explore(id, details.panels.length)
        if (!done() && !(await toggle(true))) continue
        if (!done()) await page.waitForTimeout(70)
      }
    }
    await explore()
    await probe.dispose()
  } catch (e) {
    if (e?.code === 'EEXIST') throw e
    if (process.env.FR_BUILD_DEBUG === '1') console.error(e)
    details.limited = true
  }
  details.limited ||= blocked || (!!(required.size || supplemental.size) && done())
  return finish()
}
