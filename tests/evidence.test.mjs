import test from 'node:test'
import assert from 'node:assert/strict'
import { evidenceIndex } from '../skills/frontend-review/scripts/evidence.mjs'
import { englishReport } from '../skills/frontend-review/scripts/english.mjs'
import { renderHtml } from '../skills/frontend-review/scripts/html.mjs'
function report() {
  const selector = (i,j) => 'html > body > div:nth-child('+i+') > input:nth-child('+j+')'
  const finding = (i,j) => ({ code:'FIELD_NAME', level:'error', route:'start', widths:[390], selector:selector(i,j) })
  const advisory = (i) => ({...finding(i,2), code:'MOBILE_ACTION', advisory:true, level:'info'})
  const checks = [{ id:'names', status:'fail', findings:[finding(1,2),finding(2,2),finding(3,3)] },
    { id:'responsive', status:'info', findings:[advisory(1),advisory(2)] }]
  const evidence = evidenceIndex(checks,['start-390.png', 'page-2-390.png'])
  return {checks, evidence, project:'<script>hello</script>', omitted:[], exitCode:1, version:'0.7.0',execution:'auto'}
}
test('group one varying DOM axis, preserve IDs and route captures, never merge actions', () => {
  const {checks,evidence} = report()
  assert.equal(evidence.groups.length,4)
  assert.equal(evidence.signals,5)
  assert.deepEqual(evidence.groups[0].members,['C1-F1','C1-F2'])
  assert.deepEqual(checks[0].findings[0].screenshots,['start-390.png'])
  assert.equal(checks[0].findings[0].confidence,'observed')
  assert.equal(checks[1].findings[1].confidence,'review')
})
test('both languages keep every example with safe local evidence links', () => {
  for (const html of [renderHtml, (r,dir)=>englishReport(r,dir,true)]) {
    const out=html(report(),'shots')
    assert.doesNotMatch(out, /<script>/)
    assert.match(out,/C1-F2/)
    assert.match(out,/href=".\/shots\/start-390.png"/)
    assert.doesNotMatch(html(report(),'../escape'),/href="[^"]*escape/)
  }
  assert.match(englishReport(report()), /accessible name/)
})
