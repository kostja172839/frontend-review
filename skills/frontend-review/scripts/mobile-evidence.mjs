/** A title and menu row may punctuate the same keyboard hint differently.
 * Require the entire shortcut, including any alternatives, on both sides. */
export const shortcutName = (name) => name?.replace(/ \(((?:ctrl|alt|shift|cmd)[+ ][^()]{1,48})\)$/iu, ' $1')

// Keep raw opener identities private. Saved reports are evidence, never click instructions.
const panelCaptions = new WeakMap()
export const panelCaption = (step) => panelCaptions.get(step)

/** Match a cohort across snapshots. Omit runtime strings and URLs by default. */
export function trackActions(desktop, mobile, observed, options = {}) {
  const labelled = desktop.some((a) => a.name && a.explicit)
  const required = new Map(),
    supplemental = new Map()
  const key = (a) => JSON.stringify([a.name, a.href])
  const keep = (group, a) => {
    if (!group.has(key(a)) || (group.get(key(a)).disabled && !a.disabled)) group.set(key(a), a)
  }
  for (const a of desktop) if (a.name && (!labelled || a.explicit)) keep(required, a)
  if (labelled)
    for (const a of desktop)
      if (a.name && !a.explicit && a.simple && !required.has(key(a))) keep(supplemental, a)
  const pending = () => [...required.values(), ...supplemental.values()]
  const details = {
    desktop: required.size,
    labels: labelled ? 'explicit' : 'text',
    initialMissing: 0,
    recovered: 0,
    remaining: 0,
    panels: [],
    limited: false,
    excluded: 0,
    paths: [],
    unresolved: [],
  }
  const caption = (name) => {
    const text = name?.replace(/\s+\((?:https?:\/\/|(?:ctrl|alt|shift|cmd)[+ ])[^)]+\)$/i, '')
    return options.actionLabels && text && /^[\p{L}\p{M} /_-]{1,48}$/u.test(text) ? { label: text } : {}
  }
  if (supplemental.size) details.textActions = { desktop: supplemental.size }
  const unavailable = new Map()
  function resolve(a, method, target, via = []) {
    if (!required.delete(key(a)) && !supplemental.delete(key(a))) return
    if (method)
      details.paths.push({
        desktop: a.selector,
        method,
        target,
        ...caption(a.name),
        via: via.map((s) => {
          const step = { kind: s.kind, selector: s.selector, ...caption(s.caption) }
          if (s.caption) panelCaptions.set(step, s.caption)
          return step
        }),
      })
  }
  function match(actions, method, via = []) {
    for (const a of pending()) {
      const match = actions.find(
        (b) =>
          (b.name === a.name || (method && shortcutName(b.name) === shortcutName(a.name))) &&
          (!a.href || b.href === a.href) &&
          (!b.disabled || a.disabled) &&
          (!method || b.hit !== false)
      )
      if (match) resolve(a, method, match.selector, match.via || via)
      else if (a.href && actions.some((b) => b.name === a.name && b.href !== a.href))
        unavailable.set(a.selector, 'other-destination')
      else if (actions.some((b) => b.name === a.name && b.disabled && !a.disabled))
        unavailable.set(a.selector, 'disabled')
    }
  }
  function destinations(actions, via = []) {
    for (const a of pending())
      if (a.href) {
        const link = actions.find((b) => b.href === a.href && !b.disabled && b.hit === true)
        if (link) resolve(a, 'destination', link.selector, link.via || via)
      }
  }
  match(mobile)
  details.initialMissing = required.size
  if (details.textActions) details.textActions.initialMissing = supplemental.size
  destinations(mobile)
  if (observed.length) {
    const before = pending().length
    match(observed, 'menu')
    destinations(observed)
    details.observed = before - pending().length
  }
  // A changing list is not a recovered action. Keep its selectors in a
  // separate audit trail and exclude it from the comparable desktop cohort.
  function unstable(actions) {
    for (const a of actions) {
      const group = required.has(key(a)) ? details : details.textActions
      if (!required.delete(key(a)) && !supplemental.delete(key(a))) continue
      group.desktop--
      group.initialMissing--
      ;(details.unstable ??= []).push({ selector: a.selector, reason: 'varying-list' })
    }
  }
  function finish(diagnostics = {}) {
    details.remaining = required.size
    details.recovered = details.initialMissing - required.size
    if (details.textActions) {
      details.textActions.remaining = supplemental.size
      details.textActions.recovered = details.textActions.initialMissing - supplemental.size
    }
    details.unresolved = pending().map((a) => {
      const proof = diagnostics[a.selector]
      const fallback = unavailable.get(a.selector)
      return {
        selector: a.selector,
        ...caption(a.name),
        ...proof,
        reason: proof?.reason && proof.reason !== 'not-seen' ? proof.reason : fallback || 'not-seen',
        ...(a.disabled ? { desktopDisabled: true } : {}),
        ...(a.hit === false ? { desktopCovered: true } : {}),
      }
    })
    return { details, missing: details.unresolved.map((a) => a.selector) }
  }
  return { details, pending, required, supplemental, caption, match, destinations, resolve, unstable, finish }
}

// Annotate a specific counterpart only when the desktop selector still names
// the same control. Never infer that a missing feature was recovered from CSS.
export function diagnose(pending) {
  const norm = (s) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase()
  const out = {}
  const editingNotice =
    /(?:\b(?:edit(?:ing|or)?|редактировани[ея])\b.{0,30}(?:not (?:available|supported)|disabled|unavailable).{0,14}(?:mobile|phone|small screen)|(?:mobile|phone).{0,20}(?:read.only|view.only)|редактирование.{0,20}недоступно.{0,20}мобильн)/iu
  const notice = editingNotice.test(document.body.innerText.slice(0, 60000))
  for (const { selector, name } of pending) {
    if (!/^html(?: > :nth-child\(\d+\))+$/.test(selector)) continue
    const node = document.querySelector(selector)
    if (!node) continue
    const ref = (node.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || '')
      .join(' ')
      .trim()
    if (name !== norm(node.getAttribute('aria-label') || node.title || ref || node.innerText)) continue
    const r = node.getBoundingClientRect()
    let reason
    if (node.matches(':disabled,[aria-disabled=true i]')) reason = 'disabled'
    else if (!r.width || !r.height) {
      reason = 'hidden'
      if (notice)
        for (let p = node.parentElement; p && p !== document.body; p = p.parentElement) {
          if (getComputedStyle(p).display !== 'none') continue
          if (
            /(?:^|[^a-z])editor(?:\b|[A-Z_-])/.test(p.id) ||
            /\beditor\b/i.test(p.getAttribute('aria-label') || '')
          )
            reason = 'hidden-mode'
          break
        }
    } else {
      for (let p = node.parentElement; p && p !== document.body; p = p.parentElement) {
        if (!/^(hidden|clip)$/.test(getComputedStyle(p).overflowX)) continue
        const box = p.getBoundingClientRect()
        if (r.left >= box.right || r.right <= box.left) {
          reason = 'clipped'
          out[selector] = {
            left: Math.round(r.left),
            right: Math.round(r.right),
            clipLeft: Math.round(box.left),
            clipRight: Math.round(box.right),
          }
          break
        }
      }
      if (!reason && (r.left >= innerWidth || r.right <= 0)) {
        reason = 'offscreen'
        out[selector] = { left: Math.round(r.left), right: Math.round(r.right) }
      }
    }
    if (reason) out[selector] = { ...out[selector], reason }
  }
  return out
}
