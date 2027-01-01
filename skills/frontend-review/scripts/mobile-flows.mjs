import { createProbeSession } from './probe-session.mjs'
import { buildHash, decide } from './mobile-policy.mjs'

// A visible new marker represents the postcondition selected by the team.
// The action sequence must change the outcome after the last user input.
async function visible(page, selector) {
  return page.evaluate(css => Array.from(document.querySelectorAll(css)).some(node => {
    const rect = node.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 &&
      node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  }), selector)
}

async function act(page, session, step, touch) {
  const selector = step.click || step.fill
  await page.waitForFunction(css => document.querySelector(css) !== null, selector, { timeout: 950 })
    .catch(error => { if (error.name !== 'TimeoutError') throw error })
  const count = await page.evaluate(css => document.querySelectorAll(css).length, selector)
  if (count === 0) return 'absent'
  if (count !== 1) return 'ambiguous'
  const node = await page.locator('css=' + selector).elementHandle({ timeout: 600 })
  if (!node || !await node.evaluate((el, css) => el === document.querySelector(css) &&
      !el.closest('iframe,form[action],a[href]:not([href="#"]):not([href=""]),[download],[formaction],[inert],[contenteditable],label[for],input[type=submit],button[type=submit]'), selector))
    return 'unsafe'
  if (await node.evaluate(el => el.matches(':disabled,[aria-disabled=true i]'))) return 'disabled'
  if (!await session.safe(node)) return 'unsafe'
  const allowed = await node.evaluate((el, fill) => {
    if (fill) return el.matches('input:not([type]),input[type=text],input[type=search]') &&
      !el.form && !el.readOnly && !el.value && !el.autocomplete.match(/password|email|^cc-/i)
    return el.matches('button,[role=button],[role=menuitem],[role=tab],[role=option],summary,a,[role=treeitem]') &&
      !el.closest('form') && !el.form
  }, Boolean(step.fill))
  if (!allowed) return 'unsafe'
  const activate = options => touch ? node.tap(options) : node.click(options)
  try {
    await activate({ trial: true, timeout: 950 })
  } catch (error) {
    return error.name === 'TimeoutError' && await node.evaluate(el => el.isConnected) ? 'not-actionable' : 'interrupted'
  }
  await activate({ timeout: 1100 })
  if (step.fill) {
    if (!await node.evaluate(el => document.activeElement === el && !el.form && !el.value &&
      el.matches('input:not([type]),input[type=text],input[type=search]'))) return 'interrupted'
    await node.fill(step.value)
    if (step.enter) {
      if (!await node.evaluate(el => document.activeElement === el && !el.form)) return 'interrupted'
      await node.press('Enter')
    }
  }
}

async function attempt(base, flow, steps, profile, path, repeat, deadline) {
  const meta = { profile, path, repeat, completed: 0 }
  const limits = new Set()
  const touch = profile === 'touch'
  const session = createProbeSession({ ...base, touch, width: profile === 'desktop' ? 1366 : 390,
    onLimit: reason => limits.add(reason) })
  let timer
  function stop(reason, failedAt) {
    return { ...meta, result: failedAt ? 'failed' : 'inconclusive', reason, ...(failedAt ? { failedAt } : {}) }
  }
  async function run() {
    const page = await session.fresh()
    await page.waitForFunction(css => {
      const node = document.querySelector(css)
      return node && node.getClientRects().length > 0
    }, flow.ready, { timeout: 1600 })
    if (!await visible(page, flow.ready)) return stop('not-ready')
    if (await visible(page, flow.outcome)) return stop('pre-existing')
    for (const [i, step] of steps.entries()) {
      if (i && await visible(page, flow.outcome)) return stop('premature-outcome')
      const reason = await act(page, session, step, touch)
      if (reason) return stop(reason, ['absent', 'disabled', 'not-actionable'].includes(reason) ? i + 1 : undefined)
      meta.completed++
      await session.pause(page, 140)
    }
    const until = Date.now() + 1400
    do {
      if (await visible(page, flow.outcome)) {
        await session.pause(page, 180)
        return await visible(page, flow.outcome) ? { ...meta, result: 'passed' } : stop('transient')
      }
      await session.pause(page, 110)
    } while (Date.now() < until)
    return stop('outcome-absent', steps.length + 1)
  }
  if (deadline <= Date.now()) return stop('budget')
  let result
  try {
    const cutoff = new Promise(resolve => {
      timer = setTimeout(() => resolve(stop('budget')), Math.min(11500, deadline - Date.now()))
    })
    result = await Promise.race([run(), cutoff])
  } catch {
    result = stop('unavailable')
  } finally {
    clearTimeout(timer)
    await session.close()
  }
  if (limits.size) return { ...result, limits: [...limits].sort(), result: 'inconclusive', observed: result.result }
  return result
}

export async function reviewMobileFlows(base, policy, dist) {
  const build = buildHash(dist)
  const deadline = Date.now() + 90000
  const completed = []
  for (const flow of policy.flows) {
    const attempts = []
    const paths = [flow.desktop, ...flow.alternatives]
    for (const repeat of [1, 2]) {
      for (const profile of ['desktop', 'narrow', 'touch']) {
        for (const [index, steps] of paths.entries()) {
          attempts.push(await attempt(base, flow, steps, profile, index, repeat, deadline))
          if (profile === 'desktop') break
        }
      }
    }
    completed.push({ flow, attempts, paths })
  }
  const stable = build && buildHash(dist) === build ? build : null
  const findings = []
  const runs = completed.map(({ flow, attempts, paths }) => {
    const record = policy.records.find(r => r.id === flow.id)
    const decision = decide(flow, attempts, stable, record)
    const blocking = decision.state === 'blocking'
    if (decision.state !== 'verified') findings.push({
      code: blocking ? 'MOBILE_CORE_BLOCKED' : 'MOBILE_FLOW_REVIEW',
      level: blocking ? 'error' : 'info', advisory: !blocking, route: 'start',
      flow: flow.id, reason: decision.reason,
      message: flow.id + ' · ' + (blocking ? 'Команда подтвердила недоступность основного сценария.' :
        'Сценарий требует проверки.') + ' ' + decision.reason,
      steps: 'Сверьте шаги и результат на 1366 px, 390 px и при эмуляции касаний.',
      fix: 'Восстановите доступ к результату или проверьте альтернативный путь на поддерживаемом устройстве.',
    })
    return { id: flow.id, core: flow.core, supportedDevices: flow.supportedDevices, flowHash: flow.flowHash,
      ready: flow.ready, outcome: flow.outcome,
      paths: paths.map(steps => steps.map(({ value, ...safe }) => safe)),
      attempts, decision, ...(record ? { teamEvidence: record } : {}) }
  })
  const blockers = findings.filter(f => !f.advisory).length
  return { id: 'mobileFlows', title: 'Проверка результата мобильных сценариев',
    status: blockers ? 'fail' : findings.length ? 'info' : 'pass',
    summary: 'Результат достигнут в браузере — ' + (runs.length - findings.length) +
      '. Требуют проверки — ' + (findings.length - blockers) + '. Блокируют — ' + blockers + '.',
    details: { runs, buildHash: stable, freshContexts: true, physicalDeviceTestedByEngine: false }, findings }
}
