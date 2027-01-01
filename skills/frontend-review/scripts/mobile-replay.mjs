import { createProbeSession } from './probe-session.mjs'
import { inventory, snapshotActions } from './mobile-panels.mjs'
import { panelCaption, shortcutName } from './mobile-evidence.mjs'

// Only the current scan can supply opener identities. An old selector, even
// one paired with a label from a saved report, cannot authorize a toggle.
function plans(paths, desktop) {
  const sources = new Map(desktop.map((a) => [a.selector, a]))
  const groups = new Map()
  for (const path of paths) {
    const source = sources.get(path.desktop)
    if (!source || source.disabled || !['destination', 'panel', 'scroll'].includes(path.method)) continue
    const scroll = path.via.at(-1)?.kind === 'scroll'
    if (scroll && path.via.at(-1).selector !== path.target) continue
    const steps = scroll ? path.via.slice(0, -1) : path.via
    if (steps.length > 2 || steps.some((s) => !panelCaption(s))) continue
    if (!steps.length && path.method === 'panel') continue
    const key = JSON.stringify(steps.map((s) => [s.kind, s.selector, panelCaption(s)]))
    if (!groups.has(key)) groups.set(key, { steps, checks: [] })
    const { checks } = groups.get(key)
    // All targets of a panel can be inspected with a single DOM inventory.
    if (checks.length < 80) checks.push({ source, path, scroll })
  }
  return [...groups.values()].sort((a, b) => b.steps.length - a.steps.length).slice(0, 3)
}

function probeTarget(source, target) {
  if (!target || target.href !== source.href ||
      (!source.href && (source.link !== target.link || shortcutName(target.name) !== shortcutName(source.name))))
    return 'inconclusive'
  if (target.disabled || target.hit === false) return 'unreachable'
  return target.hit === true ? 'reachable' : 'inconclusive'
}

async function replayGroup(session, { steps, checks }, mode) {
  const page = await session.fresh()
  // Wait for app shells that mount their controls only after loading a
  // translation or a lazy bundle. A missing opener is never guessed.
  await page.waitForLoadState('networkidle', { timeout: 1400 }).catch(() => {})
  if (steps.length) await page.locator(steps[0].selector).waitFor({ state: 'visible', timeout: 650 })
  let stopped = false
  const stop = () => { stopped = true }
  page.on('pageerror', stop)
  page.on('dialog', (d) => { stop(); d.dismiss().catch(() => {}) })
  page.on('framenavigated', stop)
  page.context().on('page', stop)
  page.on('request', (req) => {
    if (req.method() !== 'GET' || new URL(req.url()).origin !== session.url.origin ||
        !['image', 'stylesheet', 'font'].includes(req.resourceType())) stop()
  })
  const probe = await page.evaluateHandle(inventory, true)
  const names = checks.map(({ source }) => source.name)
  let parent = null, actions
  for (const step of steps) {
    if (stopped) return
    const { candidates } = await probe.evaluate((p, a) => p.list(a), { parent, names })
    const candidate = candidates.find((c) =>
      c.kind === step.kind && c.selector === step.selector && c.caption === panelCaption(step))
    if (!candidate || !(await session.safe(page.locator(step.selector))) || stopped) return
    parent = candidate.id
    // Revalidate the exact node, its signature and panel relationship in
    // the same JS turn as the synthetic event. Never dispatch to a target.
    if (!(await probe.evaluate((p, a) => p.toggle(a), { id: parent, touch: mode === 'touch' }))) return
    await session.pause(page, 330)
    const result = await probe.evaluate((p, i) => p.inspect(i), parent)
    if (stopped || result.status !== 'opened') return
    actions = result.actions
  }
  actions ??= await snapshotActions(page)
  const scrolling = checks.filter((c) => c.scroll).map((c) => c.source)
  let found = []
  if (scrolling.length && !stopped) {
    const hrefs = scrolling.map((a) => a.href).filter(Boolean)
    const controls = scrolling.filter((a) => !a.href && !a.link)
    const result = await probe.evaluate((p, a) => p.scrollLinks(a.hrefs, a.controls), { hrefs, controls })
    found = result.found
    await session.pause(page, 100)
  }
  if (stopped) return
  const targets = new Map(actions.map((a) => [a.selector, a]))
  for (const { path, source, scroll } of checks) {
    if (scroll) {
      // scrollLinks verifies identity and a real hit without moving an
      // overflow:hidden parent. It restores the original scroll position.
      const hit = found.some((f) => f.selector === path.target &&
        (source.href ? f.href === source.href : f.control === source.selector))
      if (hit) path.replay[mode] = 'reachable'
    } else path.replay[mode] = probeTarget(source, targets.get(path.target))
  }
}

export async function verifyPaths({ browser, url, staticRoot, replay, desktop, details }) {
  const summary = details.replay = {
    total: details.paths.length, checked: 0, toggles: 'dom', target: 'hit-test', limited: false,
  }
  for (const path of details.paths) delete path.replay
  if (!summary.total) return
  if (!browser || !url || url.hash || (!staticRoot && !replay?.has(url.href))) {
    summary.limited = true
    return
  }
  const groups = plans(details.paths, desktop)
  let expired = false, timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => { expired = true; resolve() }, 8000)
  })
  try {
    for (const group of groups) {
      if (expired) break
      for (const { path } of group.checks)
        path.replay = { narrow: 'inconclusive', touch: 'inconclusive' }
      summary.checked += group.checks.length
      await Promise.all(['narrow', 'touch'].map(async (mode) => {
        let session
        try {
          session = createProbeSession({ browser, url, staticRoot, replay, width: 390, touch: mode === 'touch' })
          await Promise.race([replayGroup(session, group, mode), deadline])
        } catch {
          summary.limited = true
        } finally {
          await session?.close()
        }
      }))
    }
  } finally {
    clearTimeout(timer)
    summary.limited ||= expired || summary.checked < summary.total || details.paths.some((p) =>
      p.replay?.narrow === 'inconclusive' || p.replay?.touch === 'inconclusive')
  }
}
