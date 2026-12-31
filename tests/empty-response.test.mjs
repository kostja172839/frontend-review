import test from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { reviewBrowser } from '../skills/frontend-review/scripts/browser.mjs'

const browser = resolveChromium(process.cwd())
for (const fixed of [false, true])
  test(
    'browser replays 503 and empty GET against ' + (fixed ? 'robust' : 'broken') + ' screen',
    { skip: !browser, timeout: 38000 },
    async (t) => {
      const root = mkdtempSync(join(tmpdir(), 'fr-api-'))
      t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
      writeFileSync(join(root, 'items.json'), '[{"title":"Test"}]')
      const fixedSource =
        "if(!res.ok)throw Error('Error loading page. Please try refreshing.');const rows=await res.json();return rows[0]?.title||'Empty'"
      const brokenSource = 'return (await res.json())[0].title'
      writeFileSync(
        join(root, 'index.html'),
        '<!doctype html><html lang="en"><title>Orders</title><style>@media(max-width:500px){button{display:none}}</style><body><main></main><button aria-label="PRIVATE_ACTION">Edit</button><button disabled aria-label="PENDING">Apply</button><script>fetch("/items.json").then(async res=>{' +
          (fixed ? fixedSource : brokenSource) +
          '}).catch(e=>e.message).then(s=>document.querySelector("main").textContent=s)</script></body></html>'
      )
      const checks = await reviewBrowser({ root }, {}, {}, [])
      const get = (id) => checks.find((c) => c.id === id)
      assert.equal(get('gateway')?.status, fixed ? 'pass' : 'fail')
      assert.equal(get('empty')?.status, fixed ? 'pass' : 'fail')
      assert.equal(get('responsive')?.status, 'info')
      assert.equal(get('responsive').findings.length, 1)
      assert.equal(get('responsive').details.runs[0].disabledBoth, 1)
      assert.equal(get('responsive').findings[0].advisory, true)
      assert.equal(get('responsive').findings[0].recovery.reason, 'hidden')
      assert.doesNotMatch(JSON.stringify(checks), /PRIVATE_ACTION/)
    }
  )
