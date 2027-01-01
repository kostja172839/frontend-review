// Read the release data locally. Optionally compare it with the unpacked raw reports.
import assert from 'node:assert/strict'
import {readFileSync, statSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {identity, read, sha, verify} from './count.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const archive = process.argv[2] ? resolve(process.argv[2]) : null
const labels = sha(readFileSync(join(root, '../0.7.0/comparison.json')))
const passes = {}
for (const name of ['first', 'sequential']) {
  const saved = read(join(root, name, 'comparison.json'))
  assert.equal(saved.sourceLabelsSha256, labels, 'The baseline label file changed')
  const dir = join(archive || root, name)
  if (archive) {
    for (const period of ['before', 'after']) {
      assert.ok(statSync(join(dir, period)).isDirectory())
    }
  }
  console.log(name)
  verify(saved, dir)
  const m = saved.summary.after.mobile
  console.log('Mobile advisories', m.advisory, 'of', m.signals.total)
  console.log('Paths', m.paths, 'attempted', m.attempted, 'untested', m.untested)
  console.table(m.combinations)
  passes[name] = saved.projects
}

for (const [key, project] of Object.entries(passes.first)) {
  const repeat = passes.sequential[key]
  for (const field of ['source', 'asset', 'entryHash']) assert.equal(project[field], repeat[field])
  assert.equal(project.before.jobs.browser.sha256, repeat.before.jobs.browser.sha256)
}
const falsePositives = period => Object.values(passes.sequential)
  .flatMap(p => p[period].rows).filter(row => row.status === 'FP').map(identity).sort()
assert.deepEqual(falsePositives('before'), falsePositives('after'))
console.log('Same false-positive identities in the baseline and sequential run:', falsePositives('after').length)
console.log(archive ? 'Raw reports checked against the release ledgers.' : 'Release ledgers checked without external raw reports.')
