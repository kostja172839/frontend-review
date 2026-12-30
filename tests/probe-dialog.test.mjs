import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { probeDialogs } from '../skills/frontend-review/scripts/probe-dialog.mjs'
import { createProbeSession } from '../skills/frontend-review/scripts/probe-session.mjs'

const runtime = resolveChromium(process.cwd())
const opts = { skip: !runtime && 'Локальный Chromium и Playwright недоступны', timeout: 30000 }
let browser
after(async () => browser?.close())

async function run(t, html) {
  const root = mkdtempSync(join(tmpdir(), 'fr-dlg-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  writeFileSync(join(root, 'index.html'), '<!doctype html><meta charset="utf-8">' + html)
  browser ??= await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    chromiumSandbox: process.platform === 'win32',
  })
  const session = createProbeSession({ browser, url: new URL('http://127.0.0.1:49197/'), staticRoot: root })
  // Keep the synthetic pages synchronous and reduce waits between focus steps.
  session.pause = async (p, ms = 10) => p.waitForTimeout(Math.min(ms, 10))
  try {
    const result = await probeDialogs(session)
    assert.doesNotMatch(JSON.stringify(result), /SECRET/)
    return result
  } finally {
    await session.close()
  }
}

test('dialog opened by a nested menu leaks focus and applies invalid width', opts, async (t) => {
  const result = await run(
    t,
    `
  <button aria-haspopup="menu" onclick="document.querySelector('section').hidden=false">Format</button>
  <section hidden><button role="menuitem" onclick="let box=document.querySelector('[role=dialog]');box.hidden=false;box.querySelector('input').focus()">Change size</button></section>
  <output>256 × 128 px</output>
  <div role="dialog" aria-modal="true" hidden>
    <h2>Dimensions</h2>
    <label>Width <input type="number" value="256"></label>
    <button onclick="const n=+document.querySelector('input').value; document.querySelector('output').textContent=Math.max(n,1)+' × 128 px';this.parentNode.hidden=true">Apply</button>
  </div>
  <script>document.onkeydown=e=>{if(e.key==='Escape')document.querySelector('[role=dialog]').hidden=true}</script>`
  )
  assert.deepEqual(
    result.dialogs.findings.map((x) => x.code),
    ['MODAL_FOCUS_ESCAPE']
  )
  assert.equal(result.dialogs.details.escapeDismissed, true)
  assert.equal(result.bounds.findings[0].code, 'NONPOSITIVE_SIZE_APPLIED')
  assert.deepEqual(
    result.bounds.details.fields[0].results.map((r) => r.size?.[0]),
    [64, 1, 1, undefined]
  )
})

test('native modal focus containment and Escape are not reported as leaks', opts, async (t) => {
  const { dialogs } = await run(
    t,
    '<button onclick="document.querySelector(\'dialog\').showModal()">Settings</button><dialog><input><button>Close</button></dialog><button>Background</button>'
  )
  assert.equal(dialogs.tested, 1)
  assert.equal(dialogs.details.escapeDismissed, true)
  assert.deepEqual(dialogs.findings, [])
})

test(
  'nonmodal popovers, external links, credential forms and dangerous actions are not explored',
  opts,
  async (t) => {
    const r = await run(
      t,
      `
 <a href="https://invalid.test/" role="button" onclick="document.querySelector('dialog').showModal()">Settings</a>
 <button aria-label="Settings" onclick="document.querySelector('dialog').showModal()">Delete account</button>
 <form><input type=password><input type=number min=1 value=1><button>Settings</button></form>
 <dialog><input type=number min=2></dialog>`
    )
    assert.equal(r.dialogs.tested + r.bounds.tested, 0)
    const open = await run(
      t,
      '<button>Background</button><aside role="dialog" aria-modal="false"><button>Help</button></aside>'
    )
    assert.equal(open.dialogs.tested, 0)
  }
)

test(
  'numeric input with defined limits gets min/max, zero, negative and native overflow probes',
  opts,
  async (t) => {
    const r = await run(t, '<form><input aria-label="SECRET" type=number min=3 max=12 step=3></form>')
    const field = r.bounds.details.fields[0]
    assert.deepEqual(
      field.results.map((s) => s.value),
      [3, 0, -1, 15, '']
    )
    assert.equal(field.nativeLargeRejected, true)
    assert.equal(field.largeSanitized, true)
    assert.equal(field.malformedSanitized, true)
    assert.deepEqual(r.bounds.findings, [])
  }
)

test('empty input yielding a visible non-finite result has a control', opts, async (t) => {
  const r = await run(
    t,
    '<input type="number" min="2" value="4" oninput="document.querySelector(\'output\').value=this.valueAsNumber*4"><output>16</output>'
  )
  assert.equal(r.bounds.findings[0].code, 'NONFINITE_OUTPUT')
  assert.equal(r.bounds.details.fields[0].results.at(-1).nonFinite, true)
})

test('an exception on invalid input needs a healthy control', opts, async (t) => {
  const query = async (expr) =>
    run(t, '<input type="number" min="1" oninput="if(' + expr + ") throw Error('SECRET')\">")
  assert.equal((await query('this.valueAsNumber < 0')).bounds.findings[0].code, 'BOUNDARY_EXCEPTION')
  assert.deepEqual((await query('true')).bounds.findings, [])
})
