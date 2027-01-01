import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseFlows, buildHash, decide } from '../skills/frontend-review/scripts/mobile-policy.mjs'
import { reviewExitCode } from '../skills/frontend-review/scripts/review.mjs'

const config = {
  id: 'open-preview', core: true, supportedDevices: ['phone-a'],
  ready: '#ready', outcome: '#preview', desktop: [{ click: '#open' }],
  alternatives: [[{ click: '#options' }, { fill: '#filter', value: 'sample' }]],
}
const parse = (overrides = {}, records = []) => parseFlows(
  { version: 1, flows: [{ ...config, ...overrides }] }, { version: 1, records }
)
const [flow] = parse().flows
const build = 'a'.repeat(64)
const evidence = {
  id: flow.id, buildHash: build, flowHash: flow.flowHash, device: 'phone-a',
  physical: true, cleanInstall: true, recoveryAbsent: true, failedAt: [1, 3], reference: 'qa-42',
}
// The direct button is absent. The alternative accepts both inputs but never shows the outcome.
const trials = [1, 2].flatMap(repeat => [
  { repeat, profile: 'desktop', path: 0, completed: 1, result: 'passed' },
  ...['narrow', 'touch'].flatMap(profile => [
    { repeat, profile, path: 0, completed: 0, result: 'failed', failedAt: 1, reason: 'absent' },
    { repeat, profile, path: 1, completed: 2, result: 'failed', failedAt: 3, reason: 'outcome-absent' },
  ]),
])
const advisory = reason => ({ state: 'advisory', reason })
const check = attempts => decide(flow, attempts, build, evidence)

test('flow identity binds the task, sequence, input and support declaration', () => {
  assert.match(flow.flowHash, /^[a-f0-9]{64}$/)
  const fill = config.alternatives[0][1]
  const alt = props => [[{ click: '#options' }, { ...fill, ...props }]]
  assert.equal(parse({ alternatives: alt({ enter: false }) }).flows[0].flowHash, flow.flowHash)
  for (const change of [
    { id: 'another' }, { core: false }, { supportedDevices: ['phone-b'] },
    { ready: '#loaded' }, { outcome: '#other' }, { desktop: [{ click: '#other' }] },
    { alternatives: [] }, { alternatives: alt({ value: 'other' }) }, { alternatives: alt({ enter: true }) },
  ]) assert.notEqual(parse(change).flows[0].flowHash, flow.flowHash)
})

test('flow schema requires an explicit core flag, bounded sequences and simple inputs', () => {
  const fill = { fill: '#filter', value: 'sample' }
  assert.throws(() => parseFlows({ version: 1, flows: [] }))
  assert.throws(() => parseFlows({ version: 2, flows: [config] }))
  assert.throws(() => parseFlows({ version: 1, flows: [config, config] }))
  for (const change of [
    { core: 'true' }, { core: undefined }, { supportedDevices: ['phone-a', 'phone-a'] },
    { supportedDevices: [''] }, { ready: '' }, { outcome: 'div >> button' },
    { desktop: [] }, { desktop: Array(9).fill(fill) }, { alternatives: [[]] },
    { alternatives: Array(4).fill([fill]) }, { desktop: [{ click: '#open', force: true }] },
    { desktop: [{ ...fill, value: 'private@example.test' }] }, { desktop: [{ ...fill, enter: 'yes' }] },
    { desktop: [{ evaluate: '1' }] }, { allowUnsafe: true },
  ]) assert.throws(() => parse(change))
})

test('QA records bind to a known flow and constrain device claims and step numbers', () => {
  assert.deepEqual(parse({}, [evidence]).records, [evidence])
  assert.throws(() => parse({}, [evidence, evidence]))
  for (const change of [
    { id: 'unknown' }, { reference: '' }, { buildHash: 'invalid' }, { flowHash: 'f'.repeat(63) },
    { device: 'phone a' }, { physical: 1 }, { cleanInstall: 'true' }, { recoveryAbsent: null },
    { failedAt: [] }, { failedAt: [0] }, { failedAt: [10] }, { failedAt: [1.5] }, { failedAt: ['1'] },
    { failedAt: [1, 1, 1, 1, 1] }, { approved: true },
  ]) assert.throws(() => parse({}, [{ ...evidence, ...change }]))
})

test('build identity covers relative paths and bytes and rejects unbound artifacts', t => {
  const root = mkdtempSync(join(tmpdir(), 'mobile-build-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  assert.equal(buildHash(), null)
  assert.equal(buildHash(root), null)
  const make = name => {
    const dir = join(root, name)
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'index.html'), 'ready')
    writeFileSync(join(dir, 'assets', 'main.js'), 'one')
    return dir
  }
  const a = make('a'), b = make('b')
  const before = buildHash(a)
  assert.match(before, /^[a-f0-9]{64}$/)
  assert.equal(buildHash(b), before)
  const file = join(b, 'assets', 'main.js')
  assert.equal(buildHash(file), null)
  writeFileSync(file, 'two')
  assert.notEqual(buildHash(b), before)
  writeFileSync(file, 'one')
  assert.equal(buildHash(b), before)
  renameSync(file, join(b, 'assets', 'other.js'))
  assert.notEqual(buildHash(b), before)
  symlinkSync(a, join(b, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal(buildHash(b), null)
})

test('blocking requires two working desktop controls and two stable failures on every mobile path', () => {
  assert.deepEqual(check([...trials].reverse()), { state: 'blocking', reason: 'team-confirmed' })
  for (const [i, trial] of trials.entries()) {
    const reason = trial.profile === 'desktop' ? 'desktop-control' : 'incomplete-or-unstable'
    assert.deepEqual(check(trials.filter((_, n) => n !== i)), advisory(reason))
    assert.deepEqual(check([...trials, trial]), advisory(reason))
    for (const change of [{ result: 'inconclusive' }, { repeat: 3 }]) {
      assert.deepEqual(check(trials.with(i, { ...trial, ...change })), advisory(reason))
    }
    if (trial.profile === 'desktop') {
      assert.deepEqual(check(trials.with(i, { ...trial, result: 'failed' })), advisory(reason))
    } else {
      assert.deepEqual(check(trials.with(i, { ...trial, result: 'passed' })), advisory('mixed-results'))
      assert.deepEqual(check(trials.with(i, { ...trial, reason: 'disabled' })), advisory(reason))
      assert.deepEqual(check(trials.with(i, { ...trial, failedAt: 2 })), advisory(reason))
    }
  }
})

test('matching but out-of-range steps cannot promote an advisory', () => {
  for (const failedAt of [0, -1, 1.5, 3, undefined]) {
    const attempts = trials.map(a => a.profile !== 'desktop' && a.path === 0 ? { ...a, failedAt } : a)
    assert.deepEqual(decide(flow, attempts, build, { ...evidence, failedAt: [failedAt, 3] }),
      advisory('incomplete-or-unstable'))
  }
})

test('a stable failure must describe the right step and have no testing limits', () => {
  const modify = change => trials.map(a => a.profile !== 'desktop' && a.path === 0 ? { ...a, ...change } : a)
  for (const reason of ['absent', 'disabled', 'not-actionable']) {
    assert.equal(check(modify({ reason })).state, 'blocking')
  }
  for (const change of [
    { reason: 'unsafe' }, { reason: undefined }, { reason: 'outcome-absent' }, { limits: ['network'] },
    { failedAt: 2, reason: 'disabled' }, { failedAt: 2, reason: 'not-actionable' },
  ]) {
    const record = { ...evidence, failedAt: [change.failedAt ?? 1, 3] }
    assert.deepEqual(decide(flow, modify(change), build, record), advisory('incomplete-or-unstable'))
  }
})

test('a direct or alternate outcome must repeat on both mobile profiles and cannot contradict QA', () => {
  for (const path of [0, 1]) {
    const attempts = trials.map(a => a.profile !== 'desktop' && a.path === path
      ? { profile: a.profile, path, repeat: a.repeat, result: 'passed', completed: path + 1 } : a)
    assert.deepEqual(decide(flow, attempts, null), { state: 'verified', reason: path ? 'alternative' : 'direct' })
    assert.deepEqual(check(attempts), advisory('conflicting-device-evidence'))
    assert.deepEqual(check(attempts.map((a, i) => a.profile === 'touch' ? trials[i] : a)), advisory('mixed-results'))
  }
})

test('secondary tasks, unsupported devices and absent build or device evidence stay advisory', () => {
  for (const [override, reason] of [[{ core: false }, 'secondary'], [{ supportedDevices: [] }, 'no-supported-device']]) {
    const [changed] = parse(override).flows
    assert.deepEqual(decide(changed, trials, build, { ...evidence, flowHash: changed.flowHash }), advisory(reason))
  }
  assert.deepEqual(decide(flow, trials, null, evidence), advisory('unbound-build'))
  assert.deepEqual(decide(flow, trials, build), advisory('awaiting-device-evidence'))
  for (const [override, reason] of [
    [{ physical: false }, 'unsupported-device'], [{ device: 'phone-b' }, 'unsupported-device'],
    [{ cleanInstall: false }, 'clean-install-unverified'], [{ recoveryAbsent: false }, 'alternatives-unverified'],
    [{ failedAt: [1] }, 'device-steps-differ'], [{ failedAt: [3, 1] }, 'device-steps-differ'],
    [{ failedAt: [1, 2] }, 'device-steps-differ'], [{ failedAt: [1, 3, 2] }, 'device-steps-differ'],
  ]) assert.deepEqual(decide(flow, trials, build, { ...evidence, ...override }), advisory(reason))
})

test('the previous device record expires when either the flow or the build changes', () => {
  assert.deepEqual(decide(flow, trials, build, { ...evidence, id: 'another' }), advisory('stale-evidence'))
  assert.deepEqual(decide(flow, trials, 'b'.repeat(64), evidence), advisory('stale-evidence'))
  const [changed] = parse({ outcome: '#new-preview' }, [evidence]).flows
  assert.deepEqual(decide(changed, trials, build, evidence), advisory('stale-evidence'))
})

test('strict mode exempts only correctly paired mobile advisories, leaving other gates intact', () => {
  const check = (id, code) => ({ id, status: 'info', findings: [{ code, advisory: true, level: 'info' }] })
  const action = check('responsive', 'MOBILE_ACTION')
  const review = check('mobileFlows', 'MOBILE_FLOW_REVIEW')
  const advisoryChecks = [action, review]
  const blocker = { id: 'mobileFlows', status: 'fail', findings: [{ code: 'MOBILE_CORE_BLOCKED', level: 'error' }] }
  for (const strict of [false, true]) {
    const exit = (...others) => reviewExitCode([...advisoryChecks, ...others], false, strict)
    assert.equal(exit(), 0)
    assert.equal(exit(blocker), 1)
    assert.equal(exit(blocker, { id: 'browser', status: 'error' }), 2)
    assert.equal(reviewExitCode(advisoryChecks, true, strict), strict ? 1 : 0)
    for (const other of [
      { ...review, findings: [] },
      { ...review, status: 'warn' }, { ...action, status: 'skip' },
      check('responsive', 'MOBILE_FLOW_REVIEW'), check('mobileFlows', 'MOBILE_ACTION'),
      check('navigation', 'MOBILE_ACTION'), check('mobileFlows', 'MOBILE_CORE_BLOCKED'),
      { ...action, findings: [...action.findings, { code: 'MOBILE_ACTION' }] },
      { ...review, findings: [{ code: 'MOBILE_FLOW_REVIEW', advisory: false }] },
    ]) assert.equal(exit(other), strict ? 1 : 0)
  }
})
