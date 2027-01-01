// Node 20+. Run next to comparison.json. Optional before/after folders contain the raw reports.
import {readFileSync, existsSync} from 'node:fs'
import {resolve, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export const read = path => JSON.parse(readFileSync(path, 'utf8'))
export const modes = ['browser','source','rollout']
export const stem = (key,mode) => key + (mode==='browser' ? '' : '-'+mode)
export const projectFields = ['project','name','stack','source','base','asset','assetDate','linked','entryHash']
export const pick = (obj,fields) => Object.fromEntries(fields.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]]))
export const identity = row => JSON.stringify(['key','mode','check','code','route','selector','widths','file','line','step','geometry'].map(k=>row[k]))
export const properties = row => pick(row,['level','advisory','confidence','message','measurement'])
export const label = row => pick(row,['status','reason','group'])
export const cause = row => row.key+'/'+row.group
export const causes = rows => new Set(rows.filter(r=>r.status==='TP').map(cause))

export function score(rows) {
  const count = status => rows.filter(r=>r.status===status).length
  const TP=count('TP'), FP=count('FP'), ENV=count('ENV'), UNK=count('UNK')
  assert.equal(rows.length, TP+FP+ENV+UNK)
  return {total:rows.length, TP, FP, ENV, UNK, precision:TP+FP ? +(100*TP/(TP+FP)).toFixed(2) : null, groups:causes(rows).size}
}

export function extract(project,version,load,selected=modes) {
  const {key,source,base}=project, rows=[], jobs={}, runs=[]
  assert.match(key,/^[a-zA-Z0-9_-]+$/)
  for (const mode of selected) {
    const bytes=load(stem(key,mode)), j=JSON.parse(bytes)
    assert.equal(j.reportKind,'frontend-review')
    assert.equal(j.version,version)
    assert.equal(j.dirty,false)
    assert.equal(j.head,source)
    assert.equal(j.base,base)
    assert.equal(j.execution,mode==='browser' ? 'auto' : 'extended')
    assert.ok([0,1].includes(j.exitCode) && j.checks.length)
    const checks=Object.fromEntries(j.checks.map(c=>[c.id,c.status]))
    assert.equal(j.checks.length,Object.keys(checks).length)
    jobs[mode]={sha256:sha(bytes),exit:j.exitCode,checks}
    for (const c of j.checks) {
      if (c.id==='responsive') {
        for(const run of c.details?.runs??[]) {
          runs.push(pick(run,['route','width','status','summary','remaining','initialMissing','recovered','omittedExamples','limited','paths','replay','unstable','unresolved','modeLimited','disabledBoth']))
        }
      }
      for (const f of c.findings) {
        const row={key,index:rows.length+1,mode,check:c.id,...pick(f,['code','signalId','message','level','advisory','confidence','selector','route','widths','file','line','measurement'])}
        const step=/№\s*(\d+)/u.exec(f.steps)
        if (step) row.step=+step[1]
        if (f.recovery?.reason) row.geometry=f.recovery.reason
        rows.push(row)
      }
    }
  }
  return {rows,jobs,runs}
}

export function mobile(list) {
  const runs=list.flatMap(p=>p.runs)
  const paths=runs.flatMap(r=>r.paths??[])
  const attempts=paths.filter(p=>p.replay)
  const tally=values=>Object.fromEntries([...new Set(values)].sort().map(k=>[k,values.filter(v=>v===k).length]))
  const actions=list.flatMap(p=>p.rows).filter(r=>r.code==='MOBILE_ACTION')
  const count=(key)=>runs.reduce((sum,r)=>sum+(r[key]??0),0)
  return {
    signals:score(actions),
    advisory:actions.filter(r=>r.advisory===true).length, error:actions.filter(r=>r.level==='error').length,
    runs:runs.length, status:tally(runs.map(r=>r.status)), limited:runs.filter(r=>r.limited).length,
    unresolved:runs.reduce((sum,r)=>sum+(r.unresolved?.length??0),0), omittedExamples:count('omittedExamples'),
    paths:paths.length, projectsWithPaths:list.filter(p=>p.runs.some(r=>r.paths?.length)).length,
    methods:tally(paths.map(p=>p.method)), attempted:attempts.length, untested:paths.length-attempts.length,
    projectsWithReplays:list.filter(p=>p.runs.some(r=>r.paths?.some(p=>p.replay))).length,
    narrow:tally(attempts.map(p=>p.replay.narrow)), touch:tally(attempts.map(p=>p.replay.touch)),
    combinations:tally(attempts.map(p=>p.replay.narrow+' / '+p.replay.touch))
  }
}

export function summary(data,period) {
  const all=Object.values(data.projects)
  const list=all.map(p=>p[period])
  const totals={}
  for (const n of [10,20,30]) {
    const batch=all.filter(p=>n===30||p.cohort===n)
    assert.equal(batch.length,n)
    totals[n]=score(batch.flatMap(p=>p[period].rows))
  }
  const checks={}
  for (const mode of data.modes) {
    const jobs=list.map(p=>p.jobs[mode])
    const statuses=jobs.flatMap(j=>Object.values(j.checks))
    const num=s=>statuses.filter(v=>v===s).length
    checks[mode]={reports:jobs.length,exit1:jobs.filter(j=>j.exit===1).length,signals:list.flatMap(p=>p.rows).filter(r=>r.mode===mode).length,
      checks:statuses.length,pass:num('pass'),warn:num('warn'),fail:num('fail'),skip:num('skip'),info:num('info'),other:statuses.filter(v=>!['pass','warn','fail','skip','info'].includes(v)).length}
  }
  return {totals,checks,mobile:mobile(list)}
}

export function delta(data) {
  const raw=period=>Object.values(data.projects).flatMap(p=>p[period].rows)
  const first=raw('before'), last=raw('after')
  const missing=(x,y)=>[...causes(x)].filter(c=>!causes(y).has(c)).sort()
  return {identityMatches:last.filter(r=>r.match).length,carried:last.filter(r=>r.basis==='carried').length,
    reviewed:last.filter(r=>r.basis==='reviewed').length,unreviewed:last.filter(r=>r.basis==='unreviewed').length,
    removed:first.filter(r=>!r.current).length,added:last.filter(r=>!r.match).length,
    unmatchedOldCauses:missing(first,last),unmatchedNewCauses:missing(last,first)}
}

export function verify(data,dir) {
  let reports=0
  const table=[]
  assert.equal(Object.keys(data.projects).length,30)
  assert.deepEqual(data.modes,data.modes.length===1 ? ['browser'] : modes)
  assert.deepEqual(delta(data),data.delta)
  const evidence=['before','after'].some(p=>existsSync(resolve(dir,p)))
  for (const period of ['before','after']) {
    const stats=summary(data,period)
    assert.deepEqual(stats,data.summary[period])
    for(const n of [10,20,30]) table.push({version:data.versions[period],projects:n,...stats.totals[n]})
    for(const [key,p] of Object.entries(data.projects)) {
      assert.equal(p.key,key)
      const {rows,jobs,runs}=p[period]
      for(const run of runs.filter(r=>r.replay)) {
        assert.equal(run.replay.checked,run.paths.filter(path=>path.replay).length)
        assert.equal(run.replay.total,run.paths.length)
      }
      for(const [i,row] of rows.entries()) {
        assert.ok(row.status && row.reason && row.group)
        assert.equal(row.index,i+1)
        assert.equal(row.key,key)
        if(period==='before' && row.current) assert.equal(p.after.rows[row.current-1].match,row.index)
        if(period==='after') {
          assert.ok(['carried','reviewed','unreviewed'].includes(row.basis))
          if(row.basis==='carried') assert.ok(row.match)
          if(row.basis==='unreviewed') assert.equal(row.status,'UNK')
        }
        if(period==='after' && row.match) {
          const old=p.before.rows[row.match-1]
          assert.equal(identity(row),identity(old))
          assert.equal(old.current,row.index)
          if(row.basis==='carried') {
            assert.deepEqual(properties(row),properties(old))
            assert.deepEqual(label(row),label(old))
          }
        }
      }
      if(evidence) {
        const raw=extract(p,data.versions[period],name=>readFileSync(resolve(dir,period,name+'.json')),data.modes)
        assert.deepEqual(raw.jobs,jobs)
        assert.deepEqual(raw.runs,runs)
        assert.deepEqual(raw.rows,rows.map(({status,reason,group,current,match,basis,...obs})=>obs))
        reports+=data.modes.length
      }
    }
  }
  console.table(table)
  if(evidence) {
    assert.equal(reports,60*data.modes.length)
    console.log(reports+' matching raw JSON reports.')
  }
  console.log('Precision excludes ENV and UNK. Groups count adjudicated causes within a project. No estimate of recall.')
}

const file=fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1])===file) {
  const dir=process.argv[2] ? resolve(process.argv[2]) : dirname(file)
  verify(read(resolve(dir,'comparison.json')),dir)
}
