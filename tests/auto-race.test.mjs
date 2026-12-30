import test from 'node:test'
import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import { autoRace } from '../skills/frontend-review/scripts/auto-race.mjs'

const moduleURL = new URL('../skills/frontend-review/scripts/auto-race.mjs', import.meta.url)
const workerSource = [
  "import {parentPort,workerData} from 'node:worker_threads'",
  'import {autoRace} from ' + JSON.stringify(moduleURL.href),
  'parentPort.postMessage(await autoRace(workerData))',
].join('\n')
const workerURL = new URL('data:text/javascript,' + encodeURIComponent(workerSource))
const file = (after) => ({ path: 'src/Panel.tsx', changed: true, after })
async function run(source) {
  const worker = new Worker(workerURL, { workerData: { files: [file(source)] } })
  try {
    return await new Promise((resolve, reject) => {
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', (code) => reject(Error('Worker exited ' + code)))
    })
  } finally {
    await worker.terminate()
  }
}

const component = (body) =>
  [
    "import React, { useEffect, useState } from 'react'",
    'function Panel({query}: {query:string}) {',
    '  const [results,setResults] = useState<string[]>([])',
    '  const [error,setError] = useState<string>()',
    '  const [loading,setLoading] = useState(false)',
    '  useEffect(() => {',
    body,
    '  }, [query])',
    '  return <div>{results.length}</div>',
    '}',
  ].join('\n')

const plain = component("fetch('/list?q=' + query).then(r => r.json()).then(setResults)")
const controlled = component(
  [
    'let disposed = false',
    'const controller = new AbortController()',
    'setLoading(true)',
    'const timer = setTimeout(() => {',
    "  api<Item[]>('/catalog', {query}, controller.signal)",
    '    .then((reply: Reply) => {if (!disposed) setResults(reply.items)})',
    '    .catch(e => {if (!disposed) setError(e.message)})',
    '    .finally(() => {if (!disposed) setLoading(false)})',
    '}, 200)',
    'return () => { disposed = true; controller.abort(); clearTimeout(timer) }',
  ].join('\n')
)

test('auto race only executes in a worker', async () => {
  assert.equal((await autoRace({ files: [file(plain)] })).status, 'skip')
})

test('auto race reproduces stale fetch results with current source and no adapter', async () => {
  const report = await run(plain)
  assert.equal(report.status, 'fail')
  assert.equal(report.details.completed, 3)
  assert.deepEqual(
    report.findings.map((x) => x.code),
    ['RACE_LATE_SUCCESS', 'RACE_PENDING', 'RACE_REPEAT']
  )
  assert.equal(report.findings[0].file, 'src/Panel.tsx')
  assert.equal(report.findings[0].line, 6)
})

test('auto race runs cleanup, deferred calls, typed then callbacks and error paths', async () => {
  const report = await run(controlled)
  assert.equal(report.status, 'pass')
  assert.equal(report.details.completed, 5)
  assert.equal(report.details.skipped, 0)
  assert.ok(report.details.scenarios.every((s) => s.status === 'pass'))
  const broken = await run(controlled.replace('disposed = true;', ''))
  assert.equal(broken.status, 'fail')
  assert.ok(broken.findings.some((f) => f.code === 'RACE_LATE_ERROR'))
})

test('auto race detects a spinner cleared by a stale finally block', async () => {
  const report = await run(controlled.replace('if (!disposed) setLoading(false)', 'setLoading(false)'))
  assert.deepEqual(
    report.findings.map((x) => x.code),
    ['RACE_PENDING']
  )
})

test('auto race honors abort on native fetch and can follow an aliased hook', async () => {
  const report = await run(
    component(
      [
        'const ac = new AbortController()',
        "fetch('/list?q=' + query, {signal:ac.signal}).then(r => r.json()).then(setResults)",
        'return () => ac.abort()',
      ].join('\n')
    )
      .replace('useEffect,', 'useEffect as run,')
      .replace('useEffect(()', 'run(()')
  )
  assert.equal(report.status, 'pass')
  assert.equal(report.details.completed, 3)
})

test('auto race skips unsupported or unobservable effects and omits handler errors from reports', async () => {
  for (const body of [
    "fetch('/constant').then(setResults)",
    'specialClient.query(query).then(setResults)',
    'fetch(query).then(r => setResults(r.missing))',
    'fetch(query).then(() => {throw Error("DO_NOT_PRINT")})',
    'fetch(query).then(setResults); fetch(query).then(setResults)',
  ]) {
    const report = await run(component(body))
    assert.equal(report.status, 'skip', body)
    assert.equal(report.details.completed, 0)
    assert.doesNotMatch(JSON.stringify(report), /DO_NOT_PRINT/)
  }
})
