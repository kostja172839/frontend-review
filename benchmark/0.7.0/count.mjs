// Run from the source release or the unpacked evidence archive, Node 20+.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const data = JSON.parse(fs.readFileSync('comparison.json','utf8'))
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const all = Object.values(data.projects)
const evidence = fs.existsSync('after')
const metric = (rows) => {
  const count = status => rows.filter(r=>r.status===status).length
  const TP=count('TP'), FP=count('FP'), ENV=count('ENV'), UNK=count('UNK')
  assert.equal(rows.length, TP+FP+ENV+UNK)
  const groups = new Set(rows.filter(r=>r.status==='TP').map(r=>r.key+'/'+r.group))
  return {total:rows.length, TP, FP, ENV, UNK, precision:+(100*TP/(TP+FP)).toFixed(2), groups:groups.size}
}
assert.equal(all.length,30)
const table=[]
for(const n of [10,20,30]){
  const batch = all.filter(p=>n===30||p.cohort===n)
  assert.equal(batch.length,n)
  for(const period of ['before','after']){
    const rows = batch.flatMap(p=>p[period].rows)
    const result = metric(rows)
    assert.deepEqual(result,data.totals[period][n])
    table.push({projects:n,period,...result})
  }
}
let reports=0
for(const p of all){
  assert.match(p.key,/^[a-zA-Z0-9_-]+$/)
  for(const period of ['before','after']){
    const {jobs,rows}=p[period]
    for(const mode of ['browser','source','rollout']){
      const job=jobs[mode]
      assert.ok(job && [0,1].includes(job.exit))
      if(!evidence) continue
      const path=period+'/'+p.key+(mode==='browser'?'':'-'+mode)+'.json'
      assert.equal(digest(path), job.sha256)
      const r=JSON.parse(fs.readFileSync(path,'utf8'))
      assert.equal(r.version,period==='before'?'0.6.0':'0.7.0')
      assert.equal(r.head,p.source)
      assert.equal(r.base,p.base)
      assert.equal(r.exitCode,job.exit)
      assert.equal(r.dirty,false)
      const actual=r.checks.flatMap(c=>c.findings.map(f=>[c.id,f.code,f.selector,f.widths,f.level,f.message]))
      const expected=rows.filter(row=>row.mode===mode).map(f=>[f.check,f.code,f.selector,f.widths,f.level,f.message])
      assert.deepEqual(actual,expected)
      reports++
    }
  }
  for(const row of p.after.rows.filter(r=>r.original)){
    const old=p.before.rows[row.original-1]
    assert.equal(old.current,row.index)
    assert.equal(old.code,row.code)
    assert.equal(old.selector,row.selector)
  }
}
console.table(table)
if(evidence) {
  assert.equal(reports,180)
  console.log(reports+' matched raw JSON reports.')
}
console.log('Counts use adjudicated signals. Groups represent presumed root causes within a project. No estimate of recall.')
