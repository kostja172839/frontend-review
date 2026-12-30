#!/usr/bin/env node
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const lock = read('lock.json')
const rows = read('labels.json')
const summary = read('summary.json')
const reports = read('reports.json')
const keys = Object.keys(lock.projects)
const statuses = ['TP', 'FP', 'ENV', 'UNK']
const kinds = ['a11y', 'functional', 'layout', 'other']
const groupId = (row) => row.key + '/' + row.group
const filled = (value) => typeof value === 'string' && value.trim().length > 0

function counts(slice) {
  const groups = new Set(slice.filter((r) => r.status === 'TP').map(groupId))
  return [slice.length, groups.size, ...statuses.map((status) => slice.filter((r) => r.status === status).length)]
}

function breakdown(field) {
  const values = [...new Set(rows.map((r) => r[field]))]
  return Object.fromEntries(values.map((value) => [value, counts(rows.filter((r) => r[field] === value))]))
}

assert.equal(lock.engine, '0.5.0')
assert.equal(keys.length, 10)
assert.equal(new Set(keys.map((key) => lock.projects[key].project)).size, keys.length)
assert.deepEqual(Object.keys(summary.perProject).sort(), [...keys].sort())
assert.deepEqual(summary.columns, ['signals', 'distinctWithinSlice', ...statuses])
assert.ok(Array.isArray(rows) && rows.length, 'Expected one label per signal')
for (const key of keys) {
  const { browser, source, rollout } = reports[key]
  for (const report of [browser, source, rollout]) {
    assert.equal(report.version, lock.engine)
    assert.equal(report.head, lock.projects[key].source)
    assert.equal(report.base, lock.projects[key].base)
  }
  const findings = browser.checks.flatMap(c => c.findings.map(f => ({ ...f, check: c.id })))
  const decisions = rows.filter(r => r.key === key)
  assert.equal(decisions.length, findings.length, key)
  findings.forEach((f, index) => {
    const row = decisions[index]
    for (const field of ['code','message','level','selector','check','widths','route'])
      assert.deepEqual(row[field], f[field], key + ' #' + (index + 1) + ' ' + field)
    assert.equal(row.suggestion, f.fix || '')
  })
}

const groups = new Map()
const next = new Map(keys.map((key) => [key, 1]))
for (const row of rows) {
  const id = row.key + ' #' + row.index
  assert.ok(next.has(row.key), 'Unknown project ' + id)
  assert.equal(row.project, lock.projects[row.key].project, 'Repository mismatch for ' + id)
  assert.equal(row.index, next.get(row.key), 'Duplicate or out-of-order label ' + id)
  next.set(row.key, row.index + 1)
  assert.ok(statuses.includes(row.status) && kinds.includes(row.kind), 'Invalid classification for ' + id)
  assert.ok(filled(row.reason) && filled(row.group) && filled(row.check) && filled(row.code), 'Incomplete ' + id)
  assert.ok(summary.perProject[row.key].covered.includes(row.check), 'Signal from an uncovered check ' + id)
  assert.ok(row.widths?.length && row.widths.every((w) => w === 390 || w === 1366), 'Invalid width for ' + id)
  if (row.status !== 'TP') continue
  assert.ok(filled(row.fix), 'Missing proposed fix for ' + id)
  const name = groupId(row)
  if (!groups.has(name)) groups.set(name, { kind: row.kind, members: [] })
  const group = groups.get(name)
  assert.equal(row.kind, group.kind, 'Inconsistent kind within ' + name)
  group.members.push('#' + row.index + ' ' + row.code)
}

const perProject = {}
const coverage = new Map()
for (const key of keys) {
  const project = lock.projects[key]
  assert.ok(Number.isInteger(project.stars) && project.stars >= 1000, 'Invalid star snapshot for ' + key)
  for (const field of ['source', 'base', 'asset']) assert.match(project[field], /^[0-9a-f]{40}$/)
  assert.match(project.entryHash, /^[0-9a-f]{64}$/)
  const run = summary.perProject[key]
  const needsHost = project.prefix !== '/' || project.entry !== 'index.html' || project.subpath.startsWith('src/')
  assert.equal(run.mode, needsHost ? '--url' : '--head-dist', 'Unexpected mount mode for ' + key)
  perProject[key] = counts(rows.filter((row) => row.key === key))
  assert.deepEqual(perProject[key], run.results, 'Project counts disagree for ' + key)

  // Only the run metadata contains checks with no findings, including skips.
  const checks = [...run.covered, ...run.skipped]
  assert.equal(new Set(checks).size, checks.length, 'Repeated check for ' + key)
  for (const check of run.covered) coverage.set(check, (coverage.get(check) ?? 0) + 1)
}
const all = counts(rows)
const byRule = breakdown('code')
const byKind = breakdown('kind')
assert.deepEqual(all, summary.all, 'Overall counts disagree')
assert.deepEqual(byRule, summary.byRule, 'Rule counts disagree')
assert.deepEqual(byKind, summary.byKind, 'Kind counts disagree')
assert.deepEqual(Object.fromEntries(coverage), summary.coverage, 'Coverage totals disagree with project metadata')

function printTable(title, data) {
  console.log('\n' + title.padEnd(22), 'Signals Groups     TP     FP    ENV    UNK')
  for (const [name, values] of Object.entries(data)) {
    console.log(name.padEnd(22), values.map((value) => String(value).padStart(6)).join(' '))
  }
}
printTable('Project', { ...perProject, Total: all })
printTable('Rule', byRule)
printTable('Kind', byKind)
console.log('\nConfirmed groups (' + groups.size + ') and project-local signal numbers')
for (const [name, { kind, members }] of groups) console.log(name, '(' + kind + ')', members.join(', '))
const [total, , tp, fp] = all
const percent = (n, d) => d ? (100 * n / d).toFixed(1) + '%' : 'n/a'
console.log('\nSignal precision', tp + '/' + (tp + fp), percent(tp, tp + fp))
console.log('Decided signals', (tp + fp) + '/' + total, percent(tp + fp, total))
console.log('Counts agree with summary.json.')
