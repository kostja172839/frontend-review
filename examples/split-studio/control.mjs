// Deliberate negative controls in memory. The original source tree remains untouched.
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { review } from '../../skills/frontend-review/scripts/review.mjs'
import { reviewRace } from '../../skills/frontend-review/scripts/race.mjs'
import { reviewRollout } from '../../skills/frontend-review/scripts/rollout.mjs'
import { renderHtml } from '../../skills/frontend-review/scripts/html.mjs'
import { withoutDisposal } from './race.mjs'
import { breakingChange } from './rollout.mjs'

const { values } = parseArgs({ options: { repo: { type: 'string' }, html: { type: 'boolean' } } })
if (!values.repo) throw Error('Укажи --repo с чистой доверенной копией FinalSDUI.')
const root = resolve(values.repo)
const head = '50ecc094fdab00d8f474f0f6334fd16a35332006'
const base = 'a34bf61b9c91b09c6ee7c3d6b45211c3dd146967'
const git = (...args) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim()
assert.equal(git('rev-parse', 'HEAD'), head)
assert.equal(git('status', '--porcelain'), '', 'Используй чистую копию проекта.')
const profile = { root, base, head }
const report = await review({ repo: root, base, check: ['bundle'], build: true, maxGrowth: 512 })
const [bundle] = report.checks
assert.equal(bundle.status, 'fail', bundle.summary)
assert.ok(bundle.findings.some((f) => f.code === 'initial-budget'))
const race = await reviewRace({ race: await withoutDisposal(profile) })
assert.equal(race.status, 'fail')
assert.equal(race.details.scenarios.filter((s) => s.status === 'fail').length, 5)
const rollout = await reviewRollout({ rollout: await breakingChange(profile) })
assert.equal(rollout.status, 'fail')
assert.equal(
  rollout.details.pairs.filter((p) => p.status === 'fail' && p.remote === head.slice(0, 7)).length,
  2
)
assert.equal(
  rollout.details.pairs.filter((p) => p.status === 'pass' && p.remote === base.slice(0, 7)).length,
  2
)
report.checks.push(race, rollout)
report.project = 'Split Studio · учебные сбои'
report.notes.unshift(
  'Искусственные условия. В исходной версии эти ошибки не обнаружены. Для реальных сборок выбран демонстрационный лимит +512 Б. В памяти отключён флаг disposed в предпросмотре и переименовано событие onView в onOpen только в новом виджете. Файлы проекта не менялись.'
)
if (values.html) console.log(renderHtml(report))
else {
  console.log(report.notes[0])
  for (const item of report.checks) console.log(item.id + ' • ' + item.summary)
  console.log('Все три проверки обнаружили ожидаемые сбои.')
}
