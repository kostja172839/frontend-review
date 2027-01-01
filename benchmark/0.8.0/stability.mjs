// Compare the two saved candidate runs without substituting a second-pass result.
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {read, identity, score, causes, properties} from './count.mjs'
const local = f => fileURLToPath(new URL(f,import.meta.url))
const first=read(local('first/comparison.json'))
const serial=read(local('sequential/comparison.json'))
assert.equal(first.sourceLabelsSha256,serial.sourceLabelsSha256)
assert.equal(first.delta.unreviewed+serial.delta.unreviewed,0)
assert.deepEqual(first.versions,serial.versions)
const stable=[],changes=[],a=[],b=[],original=[]
const ids=rows=>new Set(rows.map(identity))
for(const p of Object.values(first.projects)) {
  const q=serial.projects[p.key]
  assert.equal(q.before.jobs.browser.sha256,p.before.jobs.browser.sha256)
  assert.equal(q.asset,p.asset)
  assert.equal(q.entryHash,p.entryHash)
  const left=p.after.rows.filter(r=>r.mode==='browser'), right=q.after.rows
  const leftIds=ids(left), rightIds=ids(right)
  a.push(...left)
  b.push(...right)
  original.push(...q.before.rows)
  const matches=left.filter(r=>rightIds.has(identity(r)))
  const equal=matches.filter(r=>{
    const same=right.find(t=>identity(r)===identity(t))
    return JSON.stringify(properties(same))===JSON.stringify(properties(r))&&
           same.status===r.status&&same.group===r.group
  })
  const different=equal.length!==left.length||left.length!==right.length
  if(different) changes.push({
    key:p.key,project:p.name,first:score(left),serial:score(right),sameIdentity:matches.length,
    sameIdentityAndJudgment:equal.length,
    firstOnly:left.filter(r=>!rightIds.has(identity(r))).map(r=>[r.index,r.code,r.status,r.group]),
    serialOnly:right.filter(r=>!leftIds.has(identity(r))).map(r=>[r.index,r.code,r.status,r.group])
  })
  stable.push(...equal)
}
const groupsDelta=(x,y)=>[...causes(x)].filter(c=>!causes(y).has(c))
const mobile=rows=>score(rows.filter(r=>r.code==='MOBILE_ACTION'))
const result={baseline:score(original),first:score(a),serial:score(b),
  identicalSignalsBothCandidates:score(stable),identicalMobileBothCandidates:mobile(stable),
  causesOnlyFirst:groupsDelta(a,b),causesOnlySerial:groupsDelta(b,a),changes}
writeFileSync(local('stability.json'),JSON.stringify(result,null,2)+'\n')
console.log({...result,changes:changes.map(p=>p.key)})
