import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const hash = value => createHash('sha256').update(value).digest('hex')
const valid = ok => { if (!ok) throw Error('Invalid mobile flow or device evidence. See references/mobile-flows.md.') }
const shape = (value, names) => valid(value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(name => names.includes(name)) && names.every(name => Object.hasOwn(value, name)))
const id = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(s)
const list = (v, max) => Array.isArray(v) && v.length <= max
const digest = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
function css(s) {
  valid(typeof s === 'string' && s.trim() && s.length <= 512 && !/[\u0000-\u001f]|>>|^(?:xpath|text|role|css)=/i.test(s))
  return s
}

function sequence(steps) {
  valid(list(steps, 8) && steps.length)
  return steps.map(step => {
    if (step?.click) {
      shape(step, ['click'])
      return { click: css(step.click) }
    }
    shape(step, ['fill', 'value', ...(Object.hasOwn(step, 'enter') ? ['enter'] : [])])
    valid(typeof step.value === 'string' && /^[\p{L}\d _-]{1,48}$/u.test(step.value) &&
      (step.enter === undefined || typeof step.enter === 'boolean'))
    return { fill: css(step.fill), value: step.value, enter: step.enter === true }
  })
}

export function parseFlows(config, deviceData = { version: 1, records: [] }) {
  shape(config, ['version', 'flows'])
  valid(config.version === 1 && list(config.flows, 4) && config.flows.length)
  const flows = config.flows.map(flow => {
    shape(flow, ['id', 'core', 'supportedDevices', 'ready', 'outcome', 'desktop', 'alternatives'])
    valid(id(flow.id) && typeof flow.core === 'boolean' &&
      list(flow.supportedDevices, 12) && flow.supportedDevices.every(id) &&
      new Set(flow.supportedDevices).size === flow.supportedDevices.length && list(flow.alternatives, 3))
    const normalized = { id: flow.id, core: flow.core, supportedDevices: flow.supportedDevices,
      ready: css(flow.ready), outcome: css(flow.outcome), desktop: sequence(flow.desktop),
      alternatives: flow.alternatives.map(sequence) }
    return { ...normalized, flowHash: hash(JSON.stringify(normalized)) }
  })
  valid(new Set(flows.map(f => f.id)).size === flows.length)
  shape(deviceData, ['version', 'records'])
  valid(deviceData.version === 1 && list(deviceData.records, 4))
  const records = deviceData.records
  valid(new Set(records.map(r => r?.id)).size === records.length)
  for (const r of records) {
    shape(r, ['id', 'buildHash', 'flowHash', 'device', 'physical', 'cleanInstall', 'recoveryAbsent', 'failedAt', 'reference'])
    valid(id(r.id) && flows.some(f => f.id === r.id) && digest(r.buildHash) && digest(r.flowHash) &&
      id(r.device) && id(r.reference) && [r.physical, r.cleanInstall, r.recoveryAbsent].every(b => typeof b === 'boolean') &&
      list(r.failedAt, 4) && r.failedAt.length && r.failedAt.every(n => Number.isInteger(n) && n > 0 && n <= 9))
  }
  return { flows, records }
}

function read(path) {
  const stat = lstatSync(path)
  valid(stat.isFile() && stat.size <= 64 * 1024)
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

export const loadFlows = (path, evidence) => parseFlows(read(path), evidence ? read(evidence) : undefined)

// Only an explicitly provided, bounded static artifact can support a release decision.
// A source commit cannot establish the identity of a running development server.
export function buildHash(root) {
  if (!root) return null
  let bytes = 0, entries = 0
  const files = []
  function scan(dir, prefix, depth) {
    valid(depth < 24 && lstatSync(dir).isDirectory())
    for (const name of readdirSync(dir).sort()) {
      valid(++entries <= 8000)
      const path = join(dir, name)
      const stat = lstatSync(path)
      if (stat.isDirectory()) scan(path, prefix + name + '/', depth + 1)
      else {
        valid(stat.isFile() && (bytes += stat.size) <= 128 * 1024 * 1024)
        files.push([prefix + name, hash(readFileSync(path))])
      }
    }
  }
  try {
    scan(root, '', 0)
    return files.length ? hash(JSON.stringify(files)) : null
  } catch { return null }
}

// An explicit, trusted QA record attests the physical test. Browser automation
// cannot establish device support, exhaustive alternatives or clean install.
export function decide(flow, attempts, build, record) {
  const result = (reason, state = 'advisory') => ({ state, reason })
  const profiles = ['desktop', 'narrow', 'touch']
  const routes = [flow.desktop, ...flow.alternatives]
  const pair = (profile, path) => attempts.filter(a => a.profile === profile && a.path === path)
  const complete = rows => rows.length === 2 && [1, 2].every(n => rows.some(a => a.repeat === n))
  if (!complete(pair('desktop', 0)) || !pair('desktop', 0).every(a => a.result === 'passed'))
    return result('desktop-control')
  const mobiles = profiles.slice(1).map(profile => routes.map((_, i) => pair(profile, i)))
  const success = rows => complete(rows) && rows.every(a => a.result === 'passed')
  if (mobiles.every(paths => paths.some(success))) {
    if (record?.recoveryAbsent) return result('conflicting-device-evidence')
    return result(mobiles.every(paths => success(paths[0])) ? 'direct' : 'alternative', 'verified')
  }
  if (attempts.some(a => a.profile !== 'desktop' && a.result === 'passed')) return result('mixed-results')
  if (!mobiles.every(paths => paths.every((rows, i) => complete(rows) && rows.every(a =>
    a.result === 'failed' && !a.limits?.length && ['absent','disabled','not-actionable','outcome-absent'].includes(a.reason) &&
    Number.isInteger(a.failedAt) && a.failedAt > 0 && a.failedAt <= routes[i].length + 1 &&
    (a.reason === 'outcome-absent') === (a.failedAt === routes[i].length + 1) &&
    a.failedAt === rows[0].failedAt && a.reason === rows[0].reason)))) return result('incomplete-or-unstable')
  if (!flow.core) return result('secondary')
  if (!flow.supportedDevices.length) return result('no-supported-device')
  if (!build) return result('unbound-build')
  if (!record) return result('awaiting-device-evidence')
  if (record.id !== flow.id || record.flowHash !== flow.flowHash || record.buildHash !== build) return result('stale-evidence')
  if (!record.physical || !flow.supportedDevices.includes(record.device)) return result('unsupported-device')
  if (!record.cleanInstall) return result('clean-install-unverified')
  if (!record.recoveryAbsent) return result('alternatives-unverified')
  const failures = mobiles[1].map(rows => rows[0].failedAt)
  if (JSON.stringify(record.failedAt) !== JSON.stringify(failures)) return result('device-steps-differ')
  return result('team-confirmed', 'blocking')
}
