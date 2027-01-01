import { createProbeSession } from './probe-session.mjs'

// A fetched image, font or stylesheet is not an API failure experiment.
// Keep it in the network audit. Data endpoints without an extension stay eligible.
export const dataRequest = (type, pathname) =>
  ['fetch', 'xhr'].includes(type) &&
  !/\.(?:svgz?|ico|webp|gif|png|jpe?g|avif|bmp|woff2?|otf|ttf|css|m?js|wasm|mp[34]|webm|wav|ogg)$/i.test(pathname)

// Use in both the first page and the offline replay. Nothing from the page
// (including fragment text and input values) is persisted.
export function fragmentTargets() {
  const links = Array.from(document.querySelectorAll('a[href^="#"]')).filter(
    a => a.getClientRects().length && getComputedStyle(a).visibility !== 'hidden'
  )
  const missing = []
  for (const a of links) {
    const h = a.getAttribute('href')
    if (!/^#[\w-]+$/u.test(h) || a.hasAttribute('role') || a.hasAttribute('onclick')) continue
    const id = h.slice(1)
    if (!document.getElementById(id) && !document.getElementsByName(id).length) missing.push(h)
  }
  return { any: !!links.length, missing }
}

export async function resolveFragments(config, missing) {
  if (!missing.length || (!config.staticRoot && !config.replay?.has(config.url.href))) return 0
  const probe = createProbeSession({ ...config, group: 'fragment' })
  let resolved = 0
  try {
    const page = await probe.fresh()
    // Limit this experiment to local filter-like UIs. Never click the link,
    // type into a form or issue a request to the original app.
    const fields = 'input[type=search],input[type=text],input:not([type]),[role=searchbox]'
    if (!await page.locator(fields).count()) return 0
    const available = new Set((await page.evaluate(fragmentTargets)).missing)
    for (const hash of [...new Set(missing)].slice(0, 8)) {
      if (!available.has(hash) || !/^#[a-z0-9_-]{1,60}$/i.test(hash) ||
          /delete|logout|remove|pay|buy|send|destroy|save|checkout|publish|reset|upload|download|signout|submit|confirm/i.test(hash)) continue
      const changed = await page.evaluate(async ({ hash, fields }) => {
        const controls = Array.from(document.querySelectorAll(fields)).filter(el =>
          el.matches('input:not([type]),input[type=search],input[type=text]') &&
          el.getClientRects().length && getComputedStyle(el).visibility === 'visible' &&
          el.value !== hash.slice(1))
        if (!controls.length || location.hash === hash) return false
        location.hash = hash
        await new Promise(resolve => setTimeout(resolve, 125))
        return controls.some(el => el.isConnected && el.value === hash.slice(1) && el.getClientRects().length)
      }, { hash, fields })
      if (changed) resolved += missing.filter(h => h === hash).length
    }
  } catch {
    // A replay with missing dependencies is not evidence that a target works.
  } finally { await probe.close() }
  return resolved
}

// Evaluated in the page before Tab. Keep style snapshots in the isolated
// page JS handle, return only a boolean. Ignore layout movement and caret blink.
export function observeFocus() {
  const snapshots = new Map()
  function paint(node) {
    const r = node.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 ||
        r.x >= innerWidth || r.y >= innerHeight) return ''
    for (let p = node; p; p = p.parentElement) {
      const cs = getComputedStyle(p)
      if (cs.opacity === '0' || cs.visibility !== 'visible') return ''
    }
    const result = []
    for (const pseudo of [null, '::before', '::after']) {
      const s = getComputedStyle(node, pseudo)
      if (pseudo && (['none','normal'].includes(s.content) || s.display === 'none')) continue
      if (s.visibility !== 'visible' || s.opacity === '0') continue
      const ink = [
        s.outlineStyle !== 'none' && s.outlineWidth !== '0px' && s.outline,
        s.boxShadow !== 'none' && s.boxShadow,
        s.borderTopStyle !== 'none' && s.borderTopWidth !== '0px' && s.borderTop,
        s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor,
      ].filter(Boolean)
      if (ink.length) result.push([pseudo, s.opacity, ...ink])
    }
    return result.length ? JSON.stringify(result) : ''
  }
  const fields = document.querySelectorAll('input:not([type=hidden]),select,textarea')
  for (const field of Array.from(fields).slice(0, 24)) {
    const parent = field.parentElement
    const peers = new Set(Array.from(field.labels || []).slice(0, 3))
    if (parent && !parent.matches('html,body,form,main') &&
        parent.querySelectorAll('input,button,select,textarea').length === 1) {
      peers.add(parent)
      for (const el of Array.from(parent.children).slice(0, 12)) if (el !== field) peers.add(el)
    }
    const before = [...peers].map(el => [el, paint(el)])
    snapshots.set(field, before)
  }
  return () => (snapshots.get(document.activeElement) || []).some(([el, value]) => {
    if (!el.isConnected) return false
    const now = paint(el)
    return !!now && now !== value
  })
}
