import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { parseFlows, buildHash } from '../skills/frontend-review/scripts/mobile-policy.mjs'
import { reviewMobileFlows } from '../skills/frontend-review/scripts/mobile-flows.mjs'
import { renderHtml } from '../skills/frontend-review/scripts/html.mjs'
import { englishReport } from '../skills/frontend-review/scripts/english.mjs'
import { evidenceIndex } from '../skills/frontend-review/scripts/evidence.mjs'
import { reviewExitCode } from '../skills/frontend-review/scripts/review.mjs'

const engine = resolveChromium(process.cwd())
const opts = { skip: !engine, timeout: 95000 }
const sample = name => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8')
const config = JSON.parse(sample('mobile-flows.json'))
const html = sample('mobile-task/index.html')
const url = new URL('http://127.0.0.1:49197/')
const cli = fileURLToPath(new URL('../frontend-review.mjs', import.meta.url))

async function fixture(t, markup) {
  const browser = await engine.chromium.launch({ executablePath: engine.executablePath, chromiumSandbox: process.platform === 'win32' })
  const staticRoot = mkdtempSync(join(tmpdir(), 'task-probe-'))
  t.after(async () => { await browser.close(); rmSync(staticRoot, {recursive:true,force:true}) })
  writeFileSync(join(staticRoot,'index.html'), markup)
  return { browser, url, staticRoot }
}

test('complete CLI records a real successful alternate route in fresh profiles', opts, t => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-cli-'))
  t.after(() => rmSync(dir, {recursive:true,force:true}))
  const app = fileURLToPath(new URL('../examples/mobile-task', import.meta.url))
  const path = fileURLToPath(new URL('../examples/mobile-flows.json', import.meta.url))
  const out = join(dir,'report.html')
  const result = spawnSync(process.execPath, [cli,'--repo',app,'--auto','--check','browser','--head-dist',app,
    '--mobile-flows',path,'--out',out,'--json'], {encoding:'utf8', windowsHide:true, timeout:85000})
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  const check = report.checks.find(c => c.id === 'mobileFlows')
  const run = check.details.runs[0]
  assert.deepEqual(run.decision, {state:'verified',reason:'alternative'})
  assert.equal(run.attempts.length, 10)
  assert.equal(run.attempts.filter(a => a.result === 'passed').length, 6)
  assert.equal(run.attempts.filter(a => a.failedAt === 1).length, 4)
  assert.equal(check.details.physicalDeviceTestedByEngine, false)
  assert.match(readFileSync(out,'utf8'), /preview-draft · verified · alternative/)
  assert.match(englishReport(report, null, true),/activate #menu → activate #alternate/)
})

test('a responsive menu can open and fail to deliver a result. Only a matching QA fixture blocks', opts, async t => {
  const base = await fixture(t, html.replace("byId('alternate').onclick = ", ''))
  const policy = parseFlows(config)
  const a = await reviewMobileFlows(base, policy, base.staticRoot)
  const run = a.details.runs[0]
  assert.equal(run.decision.reason, 'awaiting-device-evidence')
  assert.equal(a.findings[0].advisory, true)
  assert.equal(reviewExitCode([a], false, true), 0)
  assert.equal(run.attempts.filter(a => a.failedAt === 3 && a.reason === 'outcome-absent').length, 4)
  // Synthetic attestation for the policy test, never evidence of a physical test.
  const fake = { id: run.id, buildHash: buildHash(base.staticRoot), flowHash: run.flowHash, device:'phone-a',
    cleanInstall:true, physical:true, recoveryAbsent:true, reference:'fixture-only', failedAt:[1,3] }
  const b = await reviewMobileFlows(base, parseFlows(config,{version:1,records:[fake]}), base.staticRoot)
  assert.equal(b.findings[0].code, 'MOBILE_CORE_BLOCKED')
  assert.equal(reviewExitCode([b], false, false), 1)
  assert.equal(b.details.physicalDeviceTestedByEngine, false)
  const report = {checks:[b],evidence:evidenceIndex([b]),omitted:[],version:'0.8.0',execution:'auto',exitCode:1}
  assert.match(renderHtml(report), /fixture-only/)
  assert.match(englishReport(report), /fixture-only/)
})

test('synthetic search input works with Enter and the trace omits the typed value', opts, async t => {
  const base = await fixture(t, '<input type=search id=q><p hidden id=answer>Results</p>' +
    '<script>q.onkeydown=e=>{if(e.key==="Enter"&&q.value==="testquery") answer.hidden=false}</script>')
  const task = { ...config.flows[0],ready:'#q',outcome:'#answer',desktop:[{fill:'#q',value:'testquery',enter:true}],alternatives:[] }
  const result = await reviewMobileFlows(base,parseFlows({version:1,flows:[task]}))
  assert.equal(result.details.runs[0].decision.reason, 'direct')
  assert.doesNotMatch(JSON.stringify(result),/testquery/)
})

test('unsafe commands, pre-existing outcomes and missing offline resources cannot establish success or a blocker', opts, async t => {
  const base = await fixture(t, '<button id=unsafe onclick="window.executed=1">Delete</button><button id=safe>Details</button>' +
    '<p id=result hidden>Ready</p><script>safe.onclick=()=>{result.hidden=false;fetch("/unseen")}</script>')
  const flows = ['unsafe','preexisting','offline'].map((id,i)=>({
    ...config.flows[0],id, ready:'#safe', outcome:i===1?'#safe':'#result', alternatives:[],
    desktop:[{click:i===0?'#unsafe':'#safe'}]
  }))
  const result = await reviewMobileFlows(base, parseFlows({version:1,flows}),base.staticRoot)
  const [unsafe, existing, denied] = result.details.runs
  assert.ok(unsafe.attempts.every(a=>a.reason==='unsafe' && !a.completed))
  assert.ok(existing.attempts.every(a=>a.reason==='pre-existing'))
  assert.ok(denied.attempts.every(a=>a.limits.includes('response') && a.observed==='passed'))
  assert.ok(result.details.runs.every(r=>r.decision.state==='advisory'))
})

test('unrequested plans never run and device evidence requires an explicit static build', () => {
  for (const flags of [['--device-evidence','a'], ['--mobile-flows','a','--extended'],
    ['--auto','--mobile-flows','a','--device-evidence','b','--url',url.href,'--head-dist','.']]) {
    const run = spawnSync(process.execPath,[cli,...flags],{encoding:'utf8',windowsHide:true})
    assert.equal(run.status,2)
  }
})
