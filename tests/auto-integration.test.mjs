import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { join, dirname } from 'node:path'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { reviewSource } from '../skills/frontend-review/scripts/source.mjs'
import { parse } from '../skills/frontend-review/scripts/parse.mjs'
import { install } from '../setup-ci.mjs'
const engine = fileURLToPath(new URL('../frontend-review.mjs', import.meta.url))
const fixture = (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fr3 project '))
  t.after(() => rmSync(root, { recursive: true, maxRetries: 3, force: true }))
  const write = (file, src) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), src)
  }
  return {
    root,
    write,
    run: (...args) =>
      spawnSync(process.execPath, [engine, '--repo', root, '--json', ...args], {
        encoding: 'utf8',
        timeout: 45000,
        windowsHide: true,
      }),
  }
}
test('installer preflights all collisions, copies CI and portable skill, is idempotent', (t) => {
  const { root, write } = fixture(t)
  const path = '.github/workflows/frontend-review.yml'
  assert.ok(install({ repo: root }).includes(path))
  assert.equal(existsSync(join(root, path)), false)
  write(path, 'do not replace')
  assert.throws(() => install({ repo: root, write: true }))
  assert.equal(readFileSync(join(root, path), 'utf8'), 'do not replace')
  assert.equal(existsSync(join(root, '.agents')), false)
  const app = fixture(t)
  const created = install({ repo: app.root, write: true })
  for (const file of [
    path,
    '.agents/skills/frontend-review/SKILL.md',
    '.github/frontend-review/summary.mjs',
    '.github/frontend-review/comment.mjs',
  ])
    assert.ok(created.includes(file))
  assert.deepEqual(install({ repo: app.root, write: true }), [])
  const cli = join(app.root, '.agents/skills/frontend-review/scripts/frontend-review.mjs')
  assert.equal(
    spawnSync(process.execPath, [cli, '--extended', '--repo', app.root], { windowsHide: true }).status,
    0
  )
})
test('source review flags newly introduced interaction problems and leaves old ones alone', () => {
  const before = 'const title = <img src="logo"/>'
  const after =
    before +
    '; function Panel(){return <form><span onClick={save}>OK</span><button onClick={cancel}>Cancel</button>{items.map((item,i)=><input key={i}/>)}</form>}'
  const groups = reviewSource({ parse, files: [{ changed: true, path: 'Panel.tsx', before, after }] })
  const codes = groups.flatMap((g) => g.findings.map((f) => f.code)).sort()
  assert.deepEqual(codes, ['FORM_DEFAULT', 'INDEX_KEY', 'POINTER_ONLY'])
  assert.ok(groups[0].findings.every((f) => f.fix && f.steps && f.line === 1))
})
test('extended scans disabled tests without executing application code', (t) => {
  const { run, write, root } = fixture(t)
  write('test.spec.js', "throw Error('do not run'); test.only('a',()=>{})")
  write('package.json', JSON.stringify({ scripts: { test: 'node --test' } }))
  const res = run('--extended')
  assert.equal(res.status, 0, res.stderr)
  const r = JSON.parse(res.stdout)
  assert.equal(r.checks.find((c) => c.id === 'coverage').findings[0].code, 'FOCUSED_TEST')
  assert.ok(!r.checks.some((c) => c.id === 'tests'))
  assert.equal(run('--extended', '--auto').status, 2)
  assert.equal(run('--auto', '--url', 'https://example.com').status, 2)
  assert.equal(run('--auto', '--routes', '//example.org').status, 2)
})
test('auto mode infers a failing race and a runnable native test from source only', (t) => {
  const { run, write, root } = fixture(t)
  write('package.json', '{"scripts":{"test":"node --test"}}')
  write(
    'search.test.mjs',
    "import {writeFileSync} from 'node:fs'; import test from 'node:test'; test('one',()=>writeFileSync('only-in-temp.txt','ok'))"
  )
  write(
    'Search.jsx',
    "import {useEffect,useState} from 'react';function Search({q}){const [r,setR]=useState([]);useEffect(()=>{fetch('/search?q='+q).then(r=>r.json()).then(setR)},[q]);return <span>{r}</span>}"
  )
  const res = run('--auto', '--check', 'race,tests')
  assert.equal(res.status, 1, res.stderr)
  const r = JSON.parse(res.stdout)
  assert.equal(r.checks[0].status, 'fail')
  assert.equal(r.checks[1].status, 'pass')
  assert.equal(existsSync(join(root, 'only-in-temp.txt')), false)
})
test(
  'static HTML needs no app server or adapters and real Chromium catches failures at both widths',
  { skip: !resolveChromium(process.cwd()) },
  (t) => {
    const { run, write } = fixture(t)
    write(
      'index.html',
      '<!doctype html><html lang="ru"><title>Контроль</title><body><form><input aria-invalid="true"><button></button></form><main style="width:2200px">Hello</main><script>throw Error("PRIVATE_TEXT")</script></body></html>'
    )
    const res = run('--auto', '--check', 'browser')
    assert.equal(res.status, 1, res.stderr)
    const r = JSON.parse(res.stdout)
    for (const id of ['runtime', 'names', 'layout'])
      assert.equal(r.checks.find((c) => c.id === id).status, 'fail', id)
    assert.equal(r.checks.find((c) => c.id === 'forms').status, 'warn')
    assert.deepEqual(r.checks[0].findings[0].widths, [390, 1366])
    assert.doesNotMatch(res.stdout, /PRIVATE_TEXT/)
  }
)
