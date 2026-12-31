import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectReport, render, validate } from '../ci/summary.mjs'
import { marker, publish } from '../ci/comment.mjs'

const head = 'a'.repeat(40)
const repository = 'org/app'
const user = { login: 'github-actions[bot]', type: 'Bot' }
const event = { state: 'open', head: { sha: head, repo: { full_name: repository } } }
const report = {
  reportKind: 'frontend-review',
  head,
  exitCode: 1,
  checks: [
    {
      id: 'bundle',
      status: 'fail',
      findings: [{ level: 'error', file: 'private-file.js', message: '@all' }],
    },
    { id: '@all', title: 'private-comment', status: 'skip', findings: [] },
  ],
}
const payload = projectReport(report, head, 'extended', 1)
const options = { head, repository, payload, number: 12, token: 'unit-test-secret' }

test('CI accepts a mobile advisory without counting it as a warning or leaking captions', () => {
  const checks = [
    {
      id: 'responsive',
      status: 'info',
      findings: [{ code: 'MOBILE_ACTION', level: 'info', advisory: true, recovery: { label: 'private' } }],
    },
  ]
  const result = projectReport({ ...report, checks, exitCode: 0 }, head, 'auto', 0)
  assert.equal(result.code, 0)
  assert.deepEqual(result.rows, [['responsive', 'info', 0, 0]])
  assert.match(render(result, head), /Рекомендация/)
  assert.doesNotMatch(JSON.stringify(result) + render(result, head), /private/)
})

function api(responses) {
  const calls = []
  const request = async (url, init) => {
    assert.ok(url.startsWith('https://api.github.com/repos/org/app/'))
    assert.equal(init.redirect, 'error')
    assert.ok(!url.includes(options.token))
    assert.ok(!init.body?.includes(options.token))
    calls.push({ url, method: init.method, body: init.body })
    const data = responses.shift()
    return { ok: data !== false, json: async () => data }
  }
  return { calls, request }
}

test('the published format accepts only typed counters, statuses and recognized check IDs', () => {
  const text = render(payload, head)
  assert.doesNotMatch(text + JSON.stringify(payload), /private-|@all/)
  assert.match(text, /Не пройдено/)
  assert.throws(() => validate({ ...payload, rows: [['race', 'pass', -1, 2]] }, head))
  assert.throws(() => validate({ ...payload, rows: [['<html>', 'pass', 1, 1]] }, head))
  assert.throws(() => validate(payload, 'b'.repeat(40)))
  assert.equal(projectReport(report, head, 'fallback', 1).code, 2)
  assert.equal(projectReport(null, head, 'auto', 2).code, 2)
})

test('next steps are bounded, prioritized and include forms without interpolating PR messages', () => {
  const rows = [
    ['links', 'warn', 0, 1],
    ['forms', 'fail', 1, 0],
    ['rollout', 'fail', 1, 0],
    ['browser', 'error', 0, 0],
  ]
  const text = render({ ...payload, rows }, head)
  assert.equal(text.match(/^- /gm).length, 3)
  assert.match(text, /Валидация форм/)
  assert.match(text, /отправку по Enter/)
  assert.match(text, /старого потребителя/)
  assert.doesNotMatch(text, /изменённую ссылку/)
  assert.match(text, /Re-run jobs/)
})

test('summary is emitted before applying a failed engine status, including a missing report', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fr-ci-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const code of [0, 1, 2]) {
    const input = join(dir, code + '.json'),
      summary = input + '.md',
      output = input + '.txt'
    if (code !== 2)
      writeFileSync(
        input,
        JSON.stringify({ ...report, exitCode: code, checks: code ? report.checks : report.checks.slice(1) })
      )
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../ci/summary.mjs', import.meta.url)), input, 'auto', String(code)],
      {
        env: { ...process.env, FR_HEAD: head, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output },
        encoding: 'utf8',
      }
    )
    assert.equal(result.status, 0, result.stderr)
    const [json, exit] = readFileSync(output, 'utf8').trim().split('\n')
    assert.equal(exit, 'code=' + code)
    assert.equal(JSON.parse(json.slice('payload='.length)).code, code)
    assert.match(readFileSync(summary, 'utf8'), /Frontend Review/)
  }
})

test('only create an issue comment when no marked bot comment exists', async () => {
  const wrongAuthor = { user: { login: 'human', type: 'User' }, body: marker + '\nmanual', id: 111 }
  const { request, calls } = api([[wrongAuthor, { user, body: 'another workflow', id: 112 }], event, {}])
  assert.equal(await publish(options, request), 'created')
  assert.equal(calls.at(-1).method, 'POST')
  assert.ok(calls.at(-1).url.endsWith('/issues/12/comments'))
  assert.ok(JSON.parse(calls.at(-1).body).body.startsWith(marker + '\n'))
})

test('paginate to update only the marked bot response and avoid identical rewrites', async () => {
  const prior = { user, body: marker + '\nold', id: 123 }
  const { request, calls } = api([Array(100).fill({}), [prior], event, {}])
  assert.equal(await publish(options, request), 'updated')
  assert.equal(calls.at(-1).method, 'PATCH')
  assert.ok(calls.at(-1).url.endsWith('/issues/comments/123'))
  const same = api([[{ ...prior, body: JSON.parse(calls.at(-1).body).body }], event])
  assert.equal(await publish(options, same.request), 'unchanged')
  assert.ok(same.calls.every((c) => c.method === 'GET'))
})

test('fork, closed PR and stale commit never cause a write', async () => {
  for (const pr of [
    { ...event, state: 'closed' },
    { ...event, head: { ...event.head, sha: 'b'.repeat(40) } },
    { ...event, head: { sha: head, repo: { full_name: 'fork/app' } } },
  ]) {
    const { request, calls } = api([[], pr])
    assert.equal(await publish(options, request), 'skipped')
    assert.ok(calls.every((c) => c.method === 'GET'))
  }
})

test('no tokens in API failures and no request with invalid output', async () => {
  const { request, calls } = api([false])
  await assert.rejects(publish({ ...options, payload: { ...payload, rows: [[1, 2, 3, 4]] } }, request))
  assert.equal(calls.length, 0)
  await assert.rejects(publish(options, request), (e) => !e.message.includes(options.token))
  assert.equal(calls.length, 1)
})
