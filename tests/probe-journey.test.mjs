import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { createProbeSession } from '../skills/frontend-review/scripts/probe-session.mjs'
import { probeJourney } from '../skills/frontend-review/scripts/probe-journey.mjs'

const runtime = resolveChromium(process.cwd())
test(
  'Local journey probes use observed results and do not submit arbitrary forms',
  { skip: !runtime && 'Playwright and Chromium required' },
  async (t) => {
    const browser = await runtime.chromium.launch({
      executablePath: runtime.executablePath,
      chromiumSandbox: process.platform === 'win32',
    })
    t.after(() => browser.close())

    async function run(body) {
      const url = new URL('http://127.0.0.1:49197/')
      const replay = new Map([
        [url.href, { contentType: 'text/html; charset=utf-8', body: '<!doctype html>' + body }],
      ])
      const ctx = createProbeSession({ browser, replay, url })
      const fresh = ctx.fresh
      let current
      ctx.fresh = async () => (current = await fresh())
      try {
        const { journey } = await probeJourney(ctx)
        assert.ok(!journey.details.interrupted)
        assert.ok(!(await current.evaluate(() => window.unexpected)))
        return journey
      } finally {
        await ctx.close()
      }
    }

    await t.test('independent TSV editor: deferred SVG after dragging two columns', async () => {
      const journey = await run(String.raw`
      <button onclick="this.hidden=true; editor.hidden=false">Paste TSV</button>
      <section id="editor" hidden>
        <textarea aria-label="TSV"></textarea>
        <div id="tab"></div>
        <button onclick="window.unexpected=true">Column</button>
        <button data-action="publish" onclick="window.unexpected=true">Bar chart</button>
        <div style="cursor:pointer" onclick="showFields()">Line graph</div>
        <section id="maps"></section>
        <svg></svg>
      </section>
      <script>
        const box = document.querySelector('textarea')
        box.oninput = () => document.querySelector('#tab').textContent = box.value
        function showFields() {
          const values = box.value.split('\n').map(s => s.split('\t'))
          const columns = values.shift()
          let last = null, n = 0
          for (const column of columns) {
            const field = document.createElement('span')
            field.innerText = column
            field.draggable = true
            field.ondragstart = e => {
              e.dataTransfer.setData('text/plain', column)
              last = column
            }
            const target = document.createElement('div')
            target.innerText = 'Drag field here'
            target.ondragover = e => e.preventDefault()
            target.ondrop = e => {
              e.preventDefault()
              if (last !== column) return
              target.innerText = last
              if (++n === 2) {
                for (const [label] of values) {
                  const node = document.createElementNS('http://www.w3.org/2000/svg', 'text')
                  node.textContent = label
                  document.querySelector('svg').append(node)
                }
              }
            }
            document.querySelector('#maps').append(field, target)
          }
        }
      </script>`)
      assert.equal(journey.tested, 2)
      assert.equal(journey.details.format, 'TSV')
      assert.deepEqual(journey.details.actions, [
        'open-paste',
        'fill',
        'parsed',
        'select-chart',
        'drag',
        'drag',
        'svg-labels',
      ])
      assert.equal(journey.findings[0].code, 'JOURNEY_POINTER_PATH')
    })

    await t.test('keyboard-enabled chart without drag and drop', async () => {
      const journey = await run(String.raw`
      <label>CSV<textarea oninput="document.querySelector('pre').textContent=this.value"></textarea></label>
      <pre></pre>
      <button onclick="document.querySelector('text').textContent=document.querySelector('pre').textContent">Pie chart</button>
      <svg><text></text></svg>`)
      assert.equal(journey.tested, 2)
      assert.equal(journey.findings.length, 0)
      assert.ok(journey.details.output)
    })

    await t.test('labels and passive drop targets alone cannot prove a workflow', async () => {
      const journey = await run(`
      <textarea placeholder="CSV"></textarea>
      <a href="/charge" onclick="window.unexpected=true">Pie chart</a>
      <button aria-label="Remove item" onclick="window.unexpected=true">Column graph</button>
      <span>Drop field here</span>`)
      assert.equal(journey.tested, 0)
      assert.deepEqual(journey.details.actions, ['fill'])
      assert.deepEqual(journey.findings, [])
    })

    await t.test('a changing filter must restore the list', async () => {
      const journey = await run(`
      <input type="search" placeholder="Search private-example" oninput="document.querySelector('ul').hidden=!!this.value">
      <ul><li>private-example</li></ul>`)
      assert.deepEqual(journey.details.rows, [1, 0, 1])
      assert.equal(journey.tested, 1)
      assert.ok(!JSON.stringify(journey).includes('private-example'))
    })

    await t.test('local settings can be changed and restored from the keyboard', async () => {
      const journey = await run('<input type="range" min="0" max="10" value="10" aria-label="Opacity">')
      assert.equal(journey.details.restored, true)
      assert.equal(journey.tested, 1)
    })

    await t.test('no editing drafts or submitting unrelated or sensitive forms', async () => {
      const journey = await run(`
      <textarea placeholder="CSV" oninput="window.unexpected=true">Draft</textarea>
      <button type="submit" onclick="window.unexpected=true">Upload data</button>
      <form method="post"><input type="password"><input type="search" oninput="window.unexpected=true"></form>`)
      assert.equal(journey.tested, 0)
      assert.deepEqual(journey.details.actions, [])
    })
  }
)
