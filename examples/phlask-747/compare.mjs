import { mkdtempSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'

// Keep raw reports local. Show every outcome, including skipped or inconclusive checks.
const cli = resolve(process.argv[2] || './frontend-review/frontend-review.mjs')
const out = mkdtempSync('results-')
const summary = []
for (const version of ['before', 'after']) {
  const command = [cli, '--repo', version, '--all', '--auto', '--check', 'browser',
    '--head-dist', version, '--mobile-flows', 'flows.json', '--lang', 'en',
    '--out', join(out, version + '.html'), '--json']
  const run = spawnSync(process.execPath, command, {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, FR_PLAYWRIGHT_ROOT: process.cwd() },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  if (run.error) throw run.error
  if (![0, 1].includes(run.status)) throw Error('Review did not complete for ' + version)
  writeFileSync(join(out, version + '.json'), run.stdout)
  const report = JSON.parse(run.stdout)
  if (report.version !== '0.8.0' || report.exitCode !== run.status) throw Error('Check CLI version and exit code')
  const mobile = report.checks.find(c => c.id === 'mobileFlows')
  if (mobile?.details?.runs?.length !== 2) throw Error('Both mobile flows are required')
  const failedChecks = report.checks.filter(c => c.status === 'fail').map(c => c.id)
  console.log(version, 'CLI exit', run.status, 'failed checks', failedChecks, 'mobileFlows', mobile.status)
  for (const flow of mobile.details.runs) {
    if (flow.attempts.length !== 6) throw Error('Missing attempts for ' + flow.id)
    for (const profile of ['desktop', 'narrow', 'touch']) {
      const attempts = flow.attempts.filter(a => a.profile === profile)
      const result = attempts.map(a => [a.result, a.reason, a.failedAt].filter(Boolean).join(' ')).join(' / ')
      console.log(flow.id, profile, result)
    }
  }
  summary.push({ version, scanner: report.version, exitCode: run.status, failedChecks,
    mobileStatus: mobile.status, ...mobile.details })
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log('Review complete. Inspect the results in', out)
