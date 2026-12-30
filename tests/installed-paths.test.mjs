import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { project } from '../skills/frontend-review/scripts/project.mjs'

test('scanning skips only the installed review skill inside additional agent roots', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'frontend-review-hosts-'))
  t.after(() => rmSync(repo, { recursive: true, force: true, maxRetries: 3 }))
  const write = file => {
    mkdirSync(dirname(join(repo, file)), {recursive:true})
    writeFileSync(join(repo, file), 'export const value = 1\n')
  }
  write('index.js')
  for (const host of ['.claude','.cursor','.github']) {
    write(host + '/skills/frontend-review/scripts/review.mjs')
    write(host + '/skills/frontend-review-demo/index.js')
  }
  const names = project({repo, all:true}).files.map(f=>f.path)
  assert.equal(names.length, 4)
  assert.ok(names.includes('index.js'))
  assert.ok(names.every(f=>!f.includes('frontend-review/')))
})
