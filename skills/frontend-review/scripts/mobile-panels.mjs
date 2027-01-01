import { probeSlides } from './mobile-slides.mjs'
import { diagnose, trackActions } from './mobile-evidence.mjs'
import { recheckActions } from './mobile-repeat.mjs'

// Keep page data in memory. Report structural selectors, never raw URLs.
// Only --action-labels opts into short captions on synthetic test pages.
export function inventory(interactive) {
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
  function destination(el) {
    if (!el.matches('a[href]') || el.matches('[download],[onclick],[role=button],[role=menuitem]')) return
    const raw = el.getAttribute('href').trim()
    if (!raw || raw === '#') return
    try {
      const url = new URL(el.href)
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return
      // Keep the original encoding, duplicate keys, order, fragment and application state.
      const parts = url.search
        .slice(1)
        .split('&')
        .filter((pair) => !/^utm_(?:source|medium|campaign|content|term|id)(?:=|$)/i.test(pair))
      url.search = parts.join('&')
      return url.href
    } catch {
      return
    }
  }
  function hit(el) {
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2,
      y = r.top + r.height / 2
    if (y < 0 || y >= innerHeight) return null
    return el.contains(document.elementFromPoint(x, y))
  }
  function actions(root) {
    const found = []
    for (const el of root.querySelectorAll(actionQuery)) {
      if (!visible(el)) continue
      const explicit = norm(el.getAttribute('aria-label') || el.title)
      const text = el.matches('button,a,[role=button],[role=menuitem]') ? norm(el.innerText) : ''
      const referenced = norm(byId(el))
      const name = explicit || referenced || (text.length <= 60 ? text : '')
      // Some component libraries put a non-tabbable visual button inside
      // a link. Count a single destination only for the same text and no
      // independently exposed button semantics or inline handler.
      const wrapper = el.parentElement
      const nested = el.matches('button[tabindex="-1"]:not([onclick],[disabled],[aria-haspopup],[aria-controls])') &&
        !explicit && !referenced && !el.form && wrapper?.matches('a[href]') &&
        wrapper.children.length === 1 && text === norm(wrapper.innerText)
      const href = destination(el) || (nested ? destination(wrapper) : undefined)
      if (!name && !href) continue
      const shortcut = el.matches('a[href^="#"]') && !!el.parentElement.querySelector(':scope > input[type=search]')
      const hashMenu = el.matches('a[href="#"]') && !!el.closest('nav,[role=navigation]')
      found.push({
        name,
        href,
        ...(shortcut ? { shortcut } : {}),
        ...(hashMenu ? { hashMenu } : {}),
        hit: hit(el),
        link: el.matches('a[href]'),
        explicit: !!explicit,
        // Avoid treating a compound card, split badge or changing counter as a stable short label.
        simple:
          !!referenced ||
          (!!text &&
            [...el.childNodes].filter(
              (n) => (n.nodeType === 3 || n instanceof HTMLElement) && norm(n.textContent)
            ).length === 1),
        selector: selector(el),
        disabled:
          el.matches(':disabled') ||
          !!el.closest('[aria-disabled=true i]') ||
          getComputedStyle(el).pointerEvents === 'none',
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
  const viewMenu = (el) =>
    el.matches('[role=button][aria-haspopup=menu]:not([href]),button[aria-haspopup=menu]') &&
    /^(?:view|layout|panels|window|display|вид|окно|панели)(?:\s*\([^)]*\))?$/iu.test(
      label(el) || norm(el.innerText)
    )
  const inlineHandler = (el) =>
    [el, ...el.querySelectorAll('*')].some((n) => n.getAttributeNames().some((a) => a.startsWith('on')))
  function menuLabel(el) {
    if (
      !el.matches('label[for]') ||
      el.closest('form,a,[href],[inert],[aria-disabled=true i]') ||
      el.querySelector('input,button,select,textarea,a,[role=button],[href],[contenteditable]') ||
      inlineHandler(el)
    )
      return
    const c = el.control
    const title = norm(label(el) || el.textContent)
    if (
      !/^(?:(?:open|toggle|main|mobile) )?(?:menu|navigation|table of contents|меню|навигация|оглавление)$/iu.test(title) ||
      !c?.matches('input[type=checkbox]:not(:checked):not(:disabled)') ||
      c.form ||
      c.matches('[form],[name],[aria-disabled=true i]') ||
      visible(c) ||
      inlineHandler(c) ||
      dangerous.test(label(c))
    )
      return
    // A real aria-controls relationship can cross container boundaries.
    const linked = document.getElementById(el.getAttribute('aria-controls') || '')
    if (
      el.getAttribute('aria-expanded') === 'false' &&
      linked?.matches('nav,[role=navigation]') &&
      !visible(linked) &&
      linked.querySelector('a[href]') &&
      !linked.contains(el) &&
      !linked.contains(c) &&
      !c.closest('form,[inert],[aria-disabled=true i]') &&
      !dangerous.test([el.title, el.textContent, c.title, c.id, label(c)].join(' '))
    )
      return { kind: 'menu-label', target: linked, caption: title, control: c, named: true }
    if (c.parentElement !== el.parentElement || /contents|оглавление/iu.test(title)) return
    const target = c.nextElementSibling
    if (
      target &&
      !visible(target) &&
      target.querySelector('a[href],button') &&
      (target.matches('nav,[role=navigation],[role=menu]') || /^(menu|navigation|nav)$/i.test(target.id))
    )
      return { kind: 'menu-label', target, caption: title, control: c }
  }
  const unsafe = (el) => {
    if (!visible(el) || !(el instanceof HTMLElement)) return true
    if (el.matches('label[for]')) return !menuLabel(el)
    if (
      el.form ||
      el.closest(
        'form,label,[href],[formaction],[form],[download],[aria-disabled=true i],[contenteditable=true]'
      ) ||
      (el.closest('a') && !(el.matches('a') && viewMenu(el) && !el.parentElement.closest('a')))
    )
      return true
    if (el.matches(':disabled,[type=submit i],[type=reset i],[popovertargetaction=hide i],[commandfor]'))
      return true
    if (
      el.querySelector(
        'input,button,select,textarea,a,[role=button],[href],[formaction],[onclick],[contenteditable=true]'
      )
    )
      return true
    if (/\b(?:location|history|window\.open)\b/i.test(el.getAttribute('onclick') || '')) return true
    const signals = [label(el), byId(el), el.title, el.textContent, el.getAttribute('onclick')]
    return signals.some((s) => dangerous.test(norm(s)))
  }
  function classify(el) {
    if (el.matches('label[for]')) return menuLabel(el)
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
  // A view-menu item without aria-controls is eligible only inside the menu
  // we just opened, and only if a unique collapsed panel corroborates it.
  function panelFor(node, parent, names) {
    if (
      !parent ||
      !viewMenu(parent.node) ||
      !parent.root.matches('[role=menu]') ||
      node.closest('[role=menu]') !== parent.root ||
      !node.matches('[role=menuitem]') ||
      node.matches('[onclick],[onpointerup],[onpointerdown],[aria-haspopup],[aria-checked],[aria-controls]')
    )
      return
    const first = node.matches('tr') && [...node.cells].find((cell) => norm(cell.innerText))
    const name = norm((first || node).innerText)
    if (
      !/^[\p{L}]{4,32}$/u.test(name) ||
      dangerous.test(name) ||
      (label(node) && label(node) !== name) ||
      inlineHandler(node)
    )
      return
    // When a tabbed sidebar has no accessible name, require a matching
    // class token AND the very same shortcut on a separate toolbar button.
    // No action is dispatched to that toolbar button.
    const shortcut = first && norm(node.cells[node.cells.length - 1].innerText)
    const corroborated =
      /^(?:(?:ctrl|alt|shift|cmd)\+){1,3}[a-z0-9]$/.test(shortcut) &&
      [...document.querySelectorAll('button[title],[role=button][title]')].some(
        (b) =>
          !b.closest('form,[href],[role=menu]') && visible(b) && label(b) === name + ' (' + shortcut + ')'
      )
    const hits = []
    for (const p of document.querySelectorAll('div[title],aside,[aria-label],[role=region]')) {
      if (
        p.contains(node) ||
        p.closest('form,[role=menu]') ||
        !label(p)
          .split(/[^\p{L}]+/u)
          .includes(name)
      )
        continue
      const r = p.getBoundingClientRect()
      if (r.width > 2 || (r.width && !/^(hidden|clip)$/.test(getComputedStyle(p).overflowX))) continue
      if (
        [...p.querySelectorAll(actionQuery)].some(
          (el) => !visible(el) && names.includes(label(el) || norm(el.textContent))
        )
      )
        hits.push(p)
      if (hits.length > 1) return
    }
    const named = hits.length === 1
    if (!named && corroborated) {
      for (const tabs of document.querySelectorAll('[role=tablist]')) {
        for (let p = tabs.parentElement; p && p !== document.body; p = p.parentElement) {
          if (p.contains(node) || p.closest('form,[role=menu]')) break
          if (
            !String(p.className)
              .replace(/([a-z])([A-Z])/g, '$1 $2')
              .toLowerCase()
              .split(/[^a-z]+/)
              .includes(name) ||
            p.getBoundingClientRect().width > 2 ||
            !/^(hidden|clip)$/.test(getComputedStyle(p).overflowX)
          )
            continue
          if (
            !hits.includes(p) &&
            [...p.querySelectorAll(actionQuery)].some(
              (el) => !visible(el) && names.includes(label(el) || norm(el.textContent))
            )
          )
            hits.push(p)
          if (hits.length > 1) return
        }
      }
    }
    if (hits.length) return { kind: 'panel-toggle', target: hits[0], caption: name, named }
  }
  function list({ parent, names }) {
    const root = parent == null ? document : references[parent].root
    const candidates = []
    let excluded = 0
    if (!root) return { candidates, excluded }
    const trigger = parent == null ? null : references[parent]
    for (const node of root.querySelectorAll('button,[role=button],summary,[role=menuitem],label[for]')) {
      if (!visible(node) || node.getAttribute('aria-expanded') === 'true') continue
      const c = classify(node) || panelFor(node, trigger, names)
      if (!c) continue
      if (c.kind !== 'panel-toggle' && (c.kind === 'details' ? c.target.open : visible(c.target))) continue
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
      const raw = c.caption || label(node) || norm(node.innerText)
      const caption = viewMenu(node) ? raw.split(' (')[0] : raw
      references.push({ ...c, node, signature: node.outerHTML, trigger, names })
      candidates.push({
        id,
        kind: c.kind,
        selector: selector(node),
        caption,
        priority: Number(viewMenu(node) || !!c.named),
      })
      if (candidates.length >= 10) break
    }
    return { candidates: candidates.sort((a, b) => b.priority - a.priority), excluded }
  }
  // Capture an object reference, not a mutable nth-child locator. Validate again
  // synchronously after scrolling and before dispatch. Do not retry on a new node.
  function toggle({ id, close, touch = false }) {
    const ref = references[id],
      node = ref.node
    if (denied || !visible(node)) return false
    node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    const r = node.getBoundingClientRect()
    if (!node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) return false
    if (ref.kind === 'panel-toggle') {
      const current = panelFor(node, ref.trigger, ref.names)
      if (
        close ||
        unsafe(node) ||
        ref.signature !== node.outerHTML ||
        ref.target !== current?.target ||
        ref.caption !== current.caption ||
        !visible(ref.trigger.root)
      )
        return false
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2
      const point = document.elementFromPoint(x, y)
      for (const type of ['pointerdown', 'pointerup']) {
        if (
          denied ||
          !node.isConnected ||
          unsafe(node) ||
          ref.signature !== node.outerHTML ||
          panelFor(node, ref.trigger, ref.names)?.target !== ref.target ||
          point !== document.elementFromPoint(x, y) ||
          !node.contains(point)
        )
          return false
        point.dispatchEvent(
          new PointerEvent(type, {
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: type === 'pointerdown' ? 1 : 0,
            pointerType: touch ? 'touch' : 'mouse',
            view: window,
          })
        )
      }
      return true
    }
    const current = classify(node)
    // Frameworks often add aria-controls only while the menu is mounted.
    const linkedAfterOpen =
      close && ref.root && current?.kind === 'aria-controls' && current.target === ref.root
    if (
      unsafe(node) ||
      (!linkedAfterOpen &&
        (ref.kind !== current?.kind || ref.target !== current.target || ref.control !== current.control))
    )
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
      if (ref.kind === 'aria-expanded' && genericMenu.test(ref.name))
        ref.previous = new Set([...document.querySelectorAll(actionQuery)].filter(visible))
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
    // A floating menu may reveal a pre-mounted group in a plain div. Do
    // not treat the page as a panel or recurse into unrelated controls.
    if (ref.previous && node.isConnected && node.getAttribute('aria-expanded') === 'true') {
      const added = actions(document).filter((a) => {
        const el = document.querySelector(a.selector)
        return el !== node && !ref.previous.has(el) && a.hit === true
      })
      if (added.length && !node.getAttribute('aria-controls'))
        return { status: 'opened', actions: added, flat: true }
    }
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
    if (
      !visible(root) ||
      (ref.kind === 'details' && !root.open) ||
      (ref.kind === 'panel-toggle' && root.getBoundingClientRect().width <= 2)
    )
      return { status: 'unchanged' }
    ref.root = root
    return { status: 'opened', actions: actions(root), overflowPx: overflow(root) }
  }
  function scrollLinks(hrefs, controls = []) {
    const found = []
    let attempts = 0
    const buttons = new Map()
    for (const a of controls) {
      if (!/^html(?: > :nth-child\(\d+\))+$/.test(a.selector)) continue
      const el = document.querySelector(a.selector)
      if (!el?.matches('button:enabled,[role=button]:not([href])') || el.closest('a,form')) continue
      if ((label(el) || norm(el.innerText)) !== a.name) continue
      const r = el.getBoundingClientRect()
      if (r.bottom <= 0 || r.top >= innerHeight) buttons.set(el, a)
    }
    for (const el of [...buttons.keys(), ...[...document.querySelectorAll('a[href]')].slice(0, 900)]) {
      if (denied) break
      const href = destination(el)
      const button = buttons.get(el)
      if ((!button && (!href || !hrefs.includes(href))) || el.closest('[aria-disabled=true i]')) continue
      if (getComputedStyle(el).pointerEvents === 'none' || !el.getClientRects().length) continue
      if (++attempts > 32) break
      const pos = []
      for (let p = el.parentElement; p; p = p.parentElement)
        if (p === document.scrollingElement || p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth)
          pos.push([p, p.scrollTop, p.scrollLeft])
      try {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
        // scrollIntoView can move overflow:hidden containers. Reject those
        // movements even if a programmatic hit test succeeds afterwards.
        const scrollable = (p, axis) => {
          let mode = getComputedStyle(p)[axis]
          if (p === document.scrollingElement && mode === 'visible')
            mode = getComputedStyle(document.body)[axis]
          return /^(auto|scroll)$/.test(mode) || (p === document.scrollingElement && mode === 'visible')
        }
        if (visible(el) && hit(el) && destination(el) === href &&
          pos.every(([p, y, x]) => (p.scrollLeft === x || scrollable(p, 'overflowX')) &&
            (p.scrollTop === y || scrollable(p, 'overflowY'))))
          found.push({ selector: selector(el), href, control: button?.selector })
      } finally {
        for (const [p, top, left] of pos) p.scrollTo({ top, left, behavior: 'instant' })
      }
    }
    return { found, limited: attempts > 32 }
  }
  // Only for the offline replay. Legacy navigation can use a placeholder
  // fragment in place of a button. Require a clipped set of *known* desktop
  // destinations inside its own navigation landmark before opening it.
  function expandLinks(hrefs) {
    const candidates = []
    for (const n of document.querySelectorAll('nav a[href="#"],[role=navigation] a[href="#"]')) {
      if (
        !visible(n) || !hit(n) || n.closest('form,label,[contenteditable],[aria-disabled=true i]') ||
        n.matches('[role],[target],[download],[ping],[referrerpolicy],[aria-expanded=true],[aria-haspopup]') ||
        n.querySelector('input,button,[role=button],a,[contenteditable]') ||
        inlineHandler(n) || n.parentElement.closest('[onclick],[onpointerup],[onpointerdown]') ||
        !/^(?:menu|navigation|меню|навигация)$/iu.test(norm(n.textContent)) ||
        (label(n) && label(n) !== norm(n.textContent)) || dangerous.test(byId(n)) ||
        dangerous.test([...n.attributes].map((a) => a.value).join(' '))
      ) continue
      const nav = n.closest('nav,[role=navigation]')
      const hidden = new Set([...nav.querySelectorAll('a[href]')]
        .filter((e) => !visible(e)).map(destination).filter((h) => h && hrefs.includes(h)))
      if (hidden.size >= 2) candidates.push({ n, nav, hidden })
    }
    if (denied || candidates.length !== 1) return
    const { n, nav, hidden } = candidates[0]
    // Let the menu listener run but never follow the anchor.
    n.addEventListener('click', (e) => e.preventDefault(), { once: true })
    HTMLElement.prototype.click.call(n)
    return { trigger: selector(n), root: selector(nav), destinations: [...hidden] }
  }
  return { list, toggle, inspect, scrollLinks, expandLinks }
}

export const snapshotActions = (page) => page.evaluate(inventory, false)

export async function inspectMobile(page, desktop, mobile, capture, localAsset, observed = [], opts = {}) {
  const tracker = trackActions(
    desktop,
    mobile,
    observed,
    opts
  )
  const { details, required, supplemental, caption, pending, match, destinations, resolve, finish } = tracker
  // The caller disposes of this context as soon as the probes end. Freeze all
  // network access, including GET, mutations on isolated servers and new tabs.
  let blocked = false,
    diagnostics = {}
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
    diagnostics =
      opts.mobileGeometry ??
      (await page.evaluate(
        diagnose,
        pending().map(({ selector, name }) => ({ selector, name }))
      ))
    const probe = await page.evaluateHandle(inventory, true)
    const scroll = async (via = []) => {
      const links = pending().map((a) => a.href).filter(Boolean)
      const controls = via.length ? [] : pending().filter((a) => !a.href && !a.link && !a.disabled)
      if ((!links.length && !controls.length) || done()) return
      const { found, limited } = await probe.evaluate((p, [urls, buttons]) => p.scrollLinks(urls, buttons), [links, controls])
      await page.waitForTimeout(100)
      if (!blocked)
        for (const { selector, href, control } of found)
          for (const a of pending())
            if (href ? a.href === href : a.selector === control)
              resolve(a, href ? 'destination' : 'scroll', selector, [...via, { kind: 'scroll', selector }])
      if (limited) details.limited = true
    }
    await scroll()
    async function explore(parent = null, parentNumber = null, via = []) {
      const { candidates, excluded } = await probe.evaluate((p, arg) => p.list(arg), {
        parent,
        names: pending().map((a) => a.name),
      })
      details.excluded += excluded
      for (const { id, kind, selector, caption: raw } of candidates) {
        if (done()) {
          details.limited = true
          return
        }
        const panel = {
          kind,
          selector,
          ...caption(raw),
          status: 'unverified',
          recovered: 0,
          ...(parent != null ? { parent: parentNumber } : {}),
        }
        details.panels.push(panel)
        const toggle = (close) => probe.evaluate((p, arg) => p.toggle(arg), { id, close })
        if (!(await toggle(false))) continue
        await page.waitForTimeout(100)
        let result = await probe.evaluate((p, i) => p.inspect(i), id)
        if (
          !blocked &&
          (kind === 'panel-toggle' || kind === 'aria-expanded' || kind === 'menu-label' ||
            result.status === 'unchanged' ||
            !result.actions?.length ||
            result.overflowPx)
        ) {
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
        const path = [...via, { kind, selector, caption: raw }]
        match(result.actions, 'panel', path)
        destinations(result.actions, path)
        if (result.actions.some((a) => a.href)) await scroll(path)
        panel.recovered = count - required.size
        if (textCount > supplemental.size) panel.textRecovered = textCount - supplemental.size
        if (result.overflowPx) panel.overflowPx = result.overflowPx
        if (capture) panel.evidence = await capture(details.panels.length)
        if (result.flat) continue
        if (parent == null && !done() && (required.size || supplemental.size))
          await explore(id, details.panels.length, path)
        if (!done() && !(await toggle(true))) continue
        if (!done()) await page.waitForTimeout(70)
      }
    }
    await explore()
    await probe.dispose()
    if (!blocked && pending().some((a) => /slide|слайд/iu.test(a.name))) {
      const tasks = pending().map(({ selector, name }) => ({ selector, name }))
      const slides = await probeSlides(page, tasks, () => blocked)
      if (!blocked)
        for (const { selector, method, target } of slides) {
          const a = pending().find((a) => a.selector === selector)
          if (a) resolve(a, method, target)
        }
    }
  } catch (e) {
    if (e?.code === 'EEXIST') throw e
    if (process.env.FR_BUILD_DEBUG === '1') console.error(e)
    details.limited = true
  }
  details.limited ||= blocked || (!!(required.size || supplemental.size) && done())
  if (pending().length && opts.url && (opts.replay || opts.staticRoot)) {
    try {
      await recheckActions(context.browser(), opts, tracker, desktop, mobile, snapshotActions, inventory)
    } catch (e) {
      if (process.env.FR_BUILD_DEBUG === '1') console.error(e)
      details.limited = true
    }
  }
  return finish(diagnostics)
}
