import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '../skills/frontend-review/scripts/parse.mjs'
import { reviewRace } from '../skills/frontend-review/scripts/race.mjs'
import guarded from '../examples/race.mjs'

const source = (body) =>
  [
    "import React, { useEffect, useState } from 'react'",
    'function Search({q}: {q:string}) {',
    '  const [results,setResults] = useState<string[]>([])',
    '  ' + body,
    '}',
  ].join('\n')
const effect = 'useEffect(() => { search(q).then(setResults) }, [q])'
const check = (after, before = null, race) =>
  reviewRace({ parse, race, files: [{ path: 'src/Search.tsx', changed: true, after, before }] })

test('race warns on the changed useEffect writer with method, path and location', async () => {
  const result = await check(source(effect))
  assert.equal(result.status, 'warn')
  const [finding] = result.findings
  assert.equal(finding.file, 'src/Search.tsx')
  assert.equal(finding.line, 4)
  assert.match(finding.message, /Search.*useEffect/)
  assert.equal(finding.level, 'warning')
})

test('race flags an async input handler or an imported effect alias', async () => {
  const input = source(
    'const update = async e => { const data = await service(e.target.value); setResults(data) }; return <input onInput={update}/> '
  )
  assert.equal((await check(input)).status, 'warn')
  const alias = source(
    'useEffect(() => { async function read(){ setResults(await service(q)) } read() },[q])'
  )
    .replace('useEffect,', 'useEffect as run,')
    .replace('useEffect(', 'run(')
  assert.equal((await check(alias)).status, 'warn')
})

test('race skips button writes, unrelated changes, read guards and single-mount effects', async () => {
  for (const body of [
    'return <button onClick={async () => setResults(await save(q))}/> ',
    'useEffect(() => { api.post(q).then(setResults) }, [q])',
    'useEffect(() => { search(q).then(setResults) }, [])',
    'useEffect(() => { let ignore=false; search(q).then(v => {if(!ignore) setResults(v)}); return () => {ignore=true} }, [q])',
    'useEffect(() => { const ac=new AbortController(); search(q,{signal:ac.signal}).then(setResults); return () => ac.abort() }, [q])',
    'useEffect(() => { const t=++seq.current; search(q).then(v => {if (t===seq.current) setResults(v)}) },[q])',
  ])
    assert.equal((await check(source(body))).status, 'skip', body)
  assert.equal((await check(source(effect) + '\n// unrelated', source(effect))).status, 'skip')
  assert.equal((await check('invalid = >')).status, 'skip')
  assert.equal((await check(null)).status, 'skip')
})

test('race passes the example on five schedules and preserves unrelated static warnings', async () => {
  const result = await reviewRace({ race: guarded })
  assert.equal(result.status, 'pass')
  assert.equal(result.details.completed, 5)
  assert.equal((await check(source(effect), null, guarded)).status, 'warn')
})

const broken = {
  create(request) {
    const state = { value: null, loading: false, error: false }
    return {
      async search(key) {
        state.loading = true
        state.error = false
        try {
          state.value = await request(key)
        } catch {
          state.error = true
        } finally {
          state.loading = false
        }
      },
      read: () => state,
    }
  },
}

test('race reports demonstrated failures for late successes, errors, pending state and repeated keys', async () => {
  const report = await reviewRace({ race: broken })
  assert.equal(report.status, 'fail')
  assert.deepEqual(
    report.findings.map((x) => x.code),
    ['RACE_LATE_SUCCESS', 'RACE_LATE_ERROR', 'RACE_PENDING', 'RACE_CURRENT_ERROR', 'RACE_REPEAT']
  )
})

test('race never echoes the thrown error or considers an invalid adapter a pass', async () => {
  for (const race of [
    null,
    {},
    {
      create() {
        throw new Error('PRIVATE_TOKEN')
      },
    },
  ]) {
    const result = await reviewRace({ race })
    assert.equal(result.status, 'warn')
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_TOKEN/)
  }
})

test('race limits time spent waiting on an unresolved adapter', { timeout: 4000 }, async () => {
  const race = {
    create(request) {
      return {
        search(key) {
          request(key)
          return new Promise(() => {})
        },
        read() {
          return { value: null, loading: true, error: false }
        },
      }
    },
  }
  const result = await reviewRace({ race })
  assert.equal(result.status, 'warn')
  assert.equal(result.details.completed, 0)
})
