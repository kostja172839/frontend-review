#!/usr/bin/env node
// Run with Node.js. Uses the public JSON files only. No network or browser required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const mobile = (r) => r.code === 'MOBILE_ACTION'
const group = (r) => r.key + ':' + r.group
const groups = (rows) => new Set(rows.filter((r) => r.status === 'TP').map(group))
const ref = (r) => r.key + ':' + r.index
const compare = (r) =>
  r.check === 'keyboard' && !r.selector ? (r.tab ?? r.steps?.match(/№\s*(\d+)/)?.[1]) : null
export const identity = (r) =>
  JSON.stringify([
    r.key,
    r.check,
    r.code,
    r.route,
    [...(r.widths ?? [])].sort((a, b) => a - b),
    r.selector,
    compare(r),
  ])

function count(rows) {
  const result = { total: rows.length, TP: 0, FP: 0, UNK: 0, ENV: 0, groups: groups(rows).size }
  for (const row of rows) {
    assert.ok(['TP', 'FP', 'UNK', 'ENV'].includes(row.status), ref(row))
    result[row.status]++
  }
  const { TP, FP, total } = result
  return { ...result, precision: TP + FP ? TP / (TP + FP) : null, confirmedShare: total ? TP / total : null }
}

function breakdown(rows, codes, keys) {
  return {
    all: count(rows),
    mobile: count(rows.filter(mobile)),
    byCode: Object.fromEntries(codes.map((code) => [code, count(rows.filter((r) => r.code === code))])),
    byProject: Object.fromEntries(
      keys.map((key) => {
        const project = rows.filter((r) => r.key === key)
        return [key, { all: count(project), mobile: count(project.filter(mobile)) }]
      })
    ),
  }
}

function cohort(before, after) {
  const retained = after.filter((r) => r.originalIndex != null)
  const ids = new Set(retained.map(identity))
  const previous = groups(before),
    current = groups(after)
  return {
    retained: count(retained),
    absent: count(before.filter((r) => !ids.has(identity(r)))),
    added: count(after.filter((r) => r.originalIndex == null)),
    retainedGroups: [...previous].filter((id) => current.has(id)).length,
    missingGroups: [...previous].filter((id) => !current.has(id)),
    newGroups: [...current].filter((id) => !previous.has(id)),
  }
}

function mobileOutcomes(labels, run) {
  const buckets = {
    emitted: [],
    matchedPath: [],
    modeLimited: [],
    unresolvedOutsideSample: [],
    otherAbsent: [],
  }
  for (const row of labels.filter(mobile)) {
    const { rows, responsive } = run.projects[row.key]
    const path = responsive.paths?.find((p) => p.desktop === row.selector)
    const unresolved = responsive.unresolved?.find((u) => u.selector === row.selector)
    const result = rows.some((r) => r.originalIndex === row.index)
      ? 'emitted'
      : path
        ? 'matchedPath'
        : unresolved?.reason === 'hidden-mode'
          ? 'modeLimited'
          : unresolved
            ? 'unresolvedOutsideSample'
            : 'otherAbsent'
    buckets[result].push(row)
  }
  return Object.fromEntries(
    Object.entries(buckets).map(([outcome, rows]) => [
      outcome,
      { ...count(rows), originalRefs: rows.map(ref) },
    ])
  )
}

function checkRun(run, lock, labels) {
  const keys = Object.keys(lock.projects)
  assert.deepEqual(Object.keys(run.projects).sort(), [...keys].sort())
  assert.ok(run.engine_sha256['scripts/frontend-review.mjs'])
  for (const hash of Object.values(run.engine_sha256)) assert.match(hash, /^[a-f0-9]{64}$/)
  const result = []
  for (const key of keys) {
    const project = run.projects[key]
    const old = labels.filter((r) => r.key === key)
    for (const field of ['source', 'base', 'asset', 'entryHash'])
      assert.equal(project[field], lock.projects[key][field])
    const rows = project.rows.map((r) => ({ ...r, key }))
    const screen = project.responsive
    assert.deepEqual([screen.route, screen.width], ['start', 390])
    for (const path of screen.paths ?? []) {
      assert.ok(path.desktop && path.method && path.target && Array.isArray(path.via))
    }
    for (const issue of screen.unresolved ?? []) assert.ok(issue.selector && issue.reason)
    for (const [i, row] of rows.entries()) {
      assert.equal(row.index, i + 1, key)
      assert.ok(row.group && row.code && row.check && row.route === 'start', ref(row))
      const candidates = old.filter((x) => identity(x) === identity(row))
      const unique = candidates.length === 1 && rows.filter((x) => identity(x) === identity(row)).length === 1
      if (unique) {
        const original = candidates[0]
        assert.equal(row.originalIndex, original.index, ref(row))
        assert.equal(row.status, original.status, ref(row))
        assert.equal(row.group, original.group, ref(row))
      } else {
        assert.equal(row.originalIndex, null, ref(row))
        assert.ok(typeof row.reason === 'string' && row.reason.trim(), ref(row) + ' needs adjudication')
      }
      if (mobile(row) && screen.unresolved) {
        assert.ok(
          screen.unresolved.some((x) => x.selector === row.selector && x.reason !== 'hidden-mode'),
          ref(row)
        )
      }
    }
    result.push(...rows)
  }
  return result
}

export function recount(data, lock, labels) {
  assert.equal(data.schema, 1)
  assert.equal(data.control.version, lock.engine)
  assert.deepEqual(data.control.engine_sha256, lock.engine_sha256)
  assert.equal(new Set(labels.map(ref)).size, labels.length)
  const control = checkRun(data.control, lock, labels)
  const candidate = checkRun(data.candidate, lock, labels)
  const codes = [...new Set([...labels, ...control, ...candidate].map((r) => r.code))].sort()
  const keys = Object.keys(lock.projects)
  const summary = (rows, run) => ({
    ...breakdown(rows, codes, keys),
    originalCohort: cohort(labels, rows),
    mobileCohort: cohort(labels.filter(mobile), rows.filter(mobile)),
    originalMobileOutcomes: mobileOutcomes(labels, run),
  })
  const delta = (filter) => {
    const a = count(control.filter(filter)),
      b = count(candidate.filter(filter))
    return {
      fewerFP: a.FP - b.FP,
      relativeReduction: a.FP ? (a.FP - b.FP) / a.FP : null,
      TPChange: b.TP - a.TP,
      signalChange: b.total - a.total,
    }
  }
  return {
    original: breakdown(labels, codes, keys),
    control: summary(control, data.control),
    candidate: summary(candidate, data.candidate),
    changeFromControl: { all: delta(() => true), mobile: delta(mobile) },
  }
}

const here = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === here) {
  const directory = resolve(process.argv[2] ?? dirname(here))
  const original = resolve(process.argv[3] ?? join(directory, '..'))
  const read = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  const ledger = read(join(directory, 'results.json'))
  const totals = recount(ledger, read(join(original, 'lock.json')), read(join(original, 'labels.json')))
  assert.deepEqual(totals, ledger.totals, 'Stored totals differ from the ledger')
  console.log(JSON.stringify(totals, null, 2))
}
