// Only labels and outcomes go into a report. A probe may carry sensitive data.
const validLabel = (s) =>
  typeof s === 'string' && /^[\p{L}\d][\p{L}\d +._-]{0,47}$/u.test(s) && s.trim() === s
function labels(list, all) {
  if (
    !Array.isArray(list) ||
    !list.length ||
    list.length > 32 ||
    new Set(list).size !== list.length ||
    [...list].some((s) => !validLabel(s) || (all && !all.includes(s)))
  )
    throw TypeError()
  return [...list]
}

function prepare(input) {
  const hosts = labels(input.hosts),
    remotes = labels(input.remotes)
  const probe = input.probe
  if (typeof probe !== 'function' || hosts.length * remotes.length > 256) throw TypeError()
  const plan = input.windows === undefined ? [{ name: 'Все пары', hosts, remotes }] : input.windows
  if (!Array.isArray(plan) || !plan.length || plan.length > 64) throw TypeError()
  const windows = Array.from(plan, (w) => {
    if (!validLabel(w.name)) throw TypeError()
    return { name: w.name, hosts: labels(w.hosts, hosts), remotes: labels(w.remotes, remotes) }
  })
  if (new Set(windows.map((w) => w.name)).size !== windows.length) throw TypeError()
  return { hosts, remotes, probe, windows }
}

export async function inspectPlan(input) {
  // Validate the entire plan before invoking the first test.
  let spec
  try {
    spec = prepare(input)
  } catch {
    return null
  }
  const pairs = []
  for (const host of spec.hosts) {
    for (const remote of spec.remotes) {
      const pair = { host, remote, status: 'unknown' }
      try {
        const outcome = await spec.probe(host, remote)
        if (typeof outcome === 'boolean') pair.status = outcome ? 'pass' : 'fail'
        else pair.reason = outcome === undefined ? 'нет данных' : 'неверный тип ответа'
      } catch {
        pair.reason = 'исключение в тесте'
      }
      pairs.push(pair)
    }
  }
  const covered = new Set()
  const windows = spec.windows.map((w) => {
    const active = pairs.filter((p) => w.hosts.includes(p.host) && w.remotes.includes(p.remote))
    active.forEach((p) => covered.add(p))
    const blockers = active.filter((p) => p.status !== 'pass')
    const status = blockers.some((p) => p.status === 'fail') ? 'fail' : blockers.length ? 'unknown' : 'pass'
    return { ...w, status, blockers }
  })
  for (const pair of pairs) pair.covered = covered.has(pair)
  return { pairs, windows }
}
