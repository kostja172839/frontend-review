import { createProbeSession } from './probe-session.mjs'

// A same-width repeat must show several changed link slots. Repeated links
// must share a parent path and an identical subtree below the varying index.
// Keep omitted locations and stable commands, even inside a rotating list.
export function varyingLinks(desktop, repeat, mobile, pending) {
  const links = (rows) => new Map(rows.filter((a) => a.href && !a.disabled).map((a) => [a.selector, a]))
  const second = links(repeat)
  const narrow = links(mobile)
  const groups = new Map()
  for (const [selector, item] of links(desktop)) {
    const parts = selector.split(' > ')
    for (let n = 2; n < parts.length; n++) {
      const key = parts.with(n, '*').join(' > ')
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(item)
    }
  }
  const rejected = new Set()
  for (const rows of groups.values()) {
    if (rows.length < 4) continue
    const swapped = rows.filter((a) => {
      const b = second.get(a.selector)
      return b && a.href !== b.href &&
        (a.name !== b.name || narrow.get(a.selector)?.name === a.name)
    })
    if (swapped.length < 3 || swapped.length < rows.length / 2) continue
    const shown = rows.map((a) => narrow.get(a.selector)).filter(Boolean)
    // Absent menus or a completely different set of links are still suspicious.
    const pool = new Set(rows.flatMap((a) => [a.href, second.get(a.selector)?.href]))
    if (new Set(shown.filter((a) => pool.has(a.href)).map((a) => a.href)).size < 2) continue
    for (const a of swapped) if (pending.includes(a)) rejected.add(a)
  }
  return [...rejected]
}

// Search shortcuts can be replaced by typing into the adjacent search field.
// Test only same-document plain fragments and a standalone, empty input.
// Report equivalent fragment navigation, not validity of the search results.
async function searchPaths(page, tracker, url, stopped) {
  const targets = tracker.pending().filter((a) => a.shortcut && !a.disabled)
  const queries = targets.filter((a) =>
    a.href && a.href.split('#')[0] === url.href && /^#[\p{L}]{1,30}$/u.test(new URL(a.href).hash))
  if (new Set(queries.map((a) => a.href)).size < 2) return
  const prepared = await page.evaluate((actions) => {
    const inputs = document.querySelectorAll('input[type=search]')
    const input = inputs[0]
    if (inputs.length !== 1 || input.form || input.value || input.readOnly || input.disabled ||
        input.closest('form,a,label,[inert],[hidden],[aria-disabled=true],[contenteditable]') ||
        input.hasAttribute('list') || input.hasAttribute('onchange') || input.hasAttribute('oninput') ||
        input.hasAttribute('onkeydown') || input.hasAttribute('onkeyup') ||
        document.querySelector('dialog[open],[aria-modal=true]')) return
    const r = input.getBoundingClientRect()
    if (document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== input) return
    const siblings = actions.filter((a) => {
      const link = document.querySelector(a.selector)
      return link?.parentElement === input.parentElement &&
        link.matches('a[href^="#"]:not([onclick],[download],[target],[role],[ping])') &&
        !link.getClientRects().length &&
        (a.href ? a.href === link.href : link.getAttribute('href') === '#')
    })
    const reset = siblings.find((a) => !a.href && /^(?:[×✕✖❌]|clear(?: search)?|очистить)$/iu.test(a.name))
    const path = []
    for (let n = input; n.parentElement; n = n.parentElement)
      path.unshift(':nth-child(' + (Array.prototype.indexOf.call(n.parentElement.children, n) + 1) + ')')
    return { input: 'html > ' + path.join(' > '), siblings: siblings.map((a) => a.selector), reset: reset?.selector }
  }, targets)
  if (!prepared) return
  const field = await page.locator(prepared.input).elementHandle()
  const matches = []
  let reset = true
  for (const a of queries.filter((a) => prepared.siblings.includes(a.selector)).slice(0, 6)) {
    if (stopped() || new URL(page.url()).hash || (await field.inputValue())) break
    const word = new URL(a.href).hash.slice(1)
    await field.fill(word)
    await page.waitForTimeout(140)
    if (page.url() !== a.href || await field.inputValue() !== word || stopped()) break
    matches.push(a)
    if (!(await field.evaluate((n) => n === document.activeElement && !n.form && n.type === 'search'))) break
    await field.press('Escape')
    await page.waitForTimeout(100)
    if (new URL(page.url()).hash || (await field.inputValue())) {
      reset = false
      break
    }
  }
  if (stopped() || matches.length < 2) return
  const via = [{ kind: 'search', selector: prepared.input }]
  for (const a of matches) tracker.resolve(a, 'search-hash', prepared.input, via)
  const clear = targets.find((a) => a.selector === prepared.reset)
  if (reset && clear && !new URL(page.url()).hash && !(await field.inputValue()))
    tracker.resolve(clear, 'search-escape', prepared.input, via)
}

async function menuPaths(page, tracker, inventory, stopped) {
  const probe = await page.evaluateHandle(inventory, true)
  const hrefs = tracker.pending().map((a) => a.href).filter(Boolean)
  const menu = await probe.evaluate((p, urls) => p.expandLinks(urls), hrefs)
  if (!menu || stopped()) return
  await page.waitForTimeout(420)
  const { found, limited } = await probe.evaluate((p, urls) => p.scrollLinks(urls), menu.destinations)
  if (limited) tracker.details.limited = true
  await page.waitForTimeout(100)
  if (!stopped()) {
    for (const { href, selector } of found) {
      const inside = selector.startsWith(menu.root + ' > ')
      if (inside) for (const a of tracker.pending()) {
        if (a.href === href) tracker.resolve(a, 'destination', selector, [
          { kind: 'menu', selector: menu.trigger }, { kind: 'scroll', selector },
        ])
      }
    }
  }
}

export async function recheckActions(browser, opts, tracker, desktop, mobile, snapshot, inventory) {
  const { staticRoot, replay } = opts
  const url = new URL(opts.url)
  if (!browser || url.hash || (!staticRoot && !replay?.has(url.href))) return
  const { details, pending } = tracker
  async function offline(width, test) {
    const session = createProbeSession({ browser, url, staticRoot, replay, width })
    try {
      const page = await session.fresh()
      let interrupted = false
      page.on('pageerror', () => { interrupted = true })
      // Changing a fragment can prompt another favicon request. The
      // session still serves local assets only, without any fallthrough.
      page.on('request', (req) => {
        const u = new URL(req.url())
        if (req.method() !== 'GET' || u.origin !== url.origin ||
            !['image', 'stylesheet', 'font'].includes(req.resourceType()) &&
            !(req.resourceType() === 'other' && /\.(?:png|ico|svg)$/i.test(u.pathname)))
          interrupted = true
      })
      page.on('dialog', (d) => { interrupted = true; d.dismiss().catch(() => {}) })
      await test(page, () => interrupted)
      if (interrupted) details.limited = true
    } catch (e) {
      if (process.env.FR_BUILD_DEBUG === '1') console.error(e)
      details.limited = true
    } finally {
      await session.close()
    }
  }
  const manyLinks = () => pending().filter((a) => a.href && !a.shortcut).length >= 3
  for (let attempt = 0; attempt < 2 && manyLinks(); attempt++) {
    const prior = details.unstable?.length || 0
    await offline(1366, async (page, stopped) => {
      await page.waitForTimeout(260)
      const repeat = await snapshot(page)
      if (stopped() || !repeat.length) return
      details.repeatDesktop = attempt + 1
      tracker.unstable(varyingLinks(desktop, repeat, mobile, pending()))
    })
    if ((details.unstable?.length || 0) === prior) break
  }
  // A fresh narrow page allows lazy content to settle without any focus
  // movement, panel toggles, or scroll left behind by other checks.
  const pendingLink = () => pending().some(a => a.href && !a.shortcut && !a.disabled)
  if (pendingLink()) await offline(390, async (page, stopped) => {
    await page.waitForTimeout(500)
    if (stopped()) return
    const probe = await page.evaluateHandle(inventory, true)
    const hrefs = pending().map((a) => a.href).filter(Boolean)
    const controls = pending().filter((a) => !a.href && !a.link && !a.disabled)
    const { found, limited } = await probe.evaluate((p, [links, buttons]) => p.scrollLinks(links, buttons), [hrefs, controls])
    await page.waitForTimeout(100)
    if (limited) details.limited = true
    if (stopped()) return
    details.repeatMobile = true
    for (const { href, selector, control } of found) {
      for (const a of pending())
        if (href ? a.href === href : a.selector === control)
          tracker.resolve(a, href ? 'destination' : 'scroll', selector, [{ kind: 'scroll', selector }])
    }
    // Virtualized documents may not mount a matching link until the reader
    // approaches its section. Observe the actual destination after each
    // passive viewport move. Never activate a result or scroll indefinitely.
    for (let step = 1; step <= 7 && !stopped() && pendingLink(); step++) {
      const moved = await page.evaluate(() => {
        const root = document.scrollingElement
        if (!root || /^(hidden|clip)$/.test(getComputedStyle(root).overflowY)) return false
        const start = scrollY
        window.scrollBy({top: Math.floor(innerHeight * 0.62), behavior: 'instant'})
        return scrollY > start
      })
      if (!moved) break
      await page.waitForTimeout(185)
      if (stopped()) break
      const now = await snapshot(page)
      if (stopped()) break
      details.scrollSteps = step
      for (const a of pending()) {
        if (!a.href || a.shortcut || a.disabled) continue
        const match = now.find(b => b.href === a.href && !b.disabled && b.hit === true)
        if (match) tracker.resolve(a, 'destination', match.selector, [{kind:'scroll', selector:match.selector}])
      }
      if (step === 7 && pendingLink()) details.limited = true
    }
  })
  if (mobile.some((a) => a.hashMenu) && pending().filter((a) => a.href).length >= 2)
    await offline(390, (page, stop) => menuPaths(page, tracker, inventory, stop))
  if (pending().some((a) => a.shortcut && a.href))
    await offline(390, (page, stop) => searchPaths(page, tracker, url, stop))
}
