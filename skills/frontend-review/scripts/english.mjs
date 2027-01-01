import { clean } from './project.mjs'

const guides = {
  LOW_CONTRAST: 'Check the foreground and background at the measured size. Adjust the color or weight and measure again.',
  FIELD_NAME: 'The field has no accessible name. Associate a visible label with the input and inspect its accessibility tree.',
  BUTTON_NAME: 'The button has no accessible name. Give it a label that describes its action.',
  LINK_NAME: 'The link has no accessible name. Add text that identifies the destination.',
  IMAGE_NAME: 'Check the image in the accessibility tree. Provide alternative text or mark decorative images with empty alt.',
  BROKEN_IMAGE: 'The image did not load. Check its URL, response and dimensions.',
  NO_LANG: 'The document has no language. Set the root lang attribute to the page language.',
  NO_TITLE: 'Give the document a meaningful title.',
  NO_VIEWPORT: 'Check mobile scaling and declare a viewport.',
  ZOOM_DISABLED: 'The viewport disables user zoom. Allow users to magnify the page.',
  HORIZONTAL_SCROLL: 'The document is wider than the viewport. Trace the overflowing element and check local scrolling.',
  HIDDEN_FOCUS: 'Tab enters an aria-hidden region. Remove the hidden state or take inactive controls out of the tab order.',
  INVISIBLE_FOCUS: 'Tab reaches a visually hidden control. Check for an indicator on the control, its label and its wrapper.',
  TAB_ORDER: 'A positive tabindex overrides DOM order. Check that the keyboard path follows the visible layout.',
  CUSTOM_TAB: 'Check whether the custom control can be reached with Tab and activated from the keyboard.',
  NO_TAB: 'No sampled Tab step reached a control. Check the focus order and any overlays.',
  MOBILE_ACTION: 'Advisory only. Compare the desktop action with menus and scrolling at 390 px. Verify the same outcome before reporting a missing feature.',
  MOBILE_CORE_BLOCKED: 'Team QA confirmed a blocked core task on a supported device after a clean install. Recheck all paths before releasing.',
  MOBILE_FLOW_REVIEW: 'Advisory. Check the sequence and the expected outcome with the team.',
  MOBILE_MENU_CLIPPED: 'Open the navigation menu and check the text at both edges. Let the menu grow or scroll when its rows do not fit.',
  MOBILE_PANEL_CLIPPED: 'Open the panel at 390 px. Check its edges and whether scrolling exposes the missing controls.',
  BLOCKED_REQUEST: 'The test blocked an external or state-changing request. Reproduce with disposable local data before blaming the app.',
  PAGE_EXCEPTION: 'An uncaught exception occurred on load. Check the first exception and any missing dependencies.',
  NO_CONTENT: 'Check the entry point, HTML response and initial render.',
  LOCAL_RESOURCE: 'A local request failed. Check asset paths and the available API.',
  BROKEN_FRAGMENT: 'No matching target was found. Check the section ID and any client-side routing.',
  API_FEEDBACK: 'A simulated HTTP 503 produced no recognized error notice. Verify the visible fallback and retry path.',
  API_CRASH: 'A simulated HTTP 503 caused an empty view or exception. Handle failed responses before rendering.',
  RETRY: 'Recovery after retry was inconclusive. Confirm a fresh request and disappearance of the error screen.',
  LOCAL_EXPORT_MISMATCH: 'Check the imported symbol against the provider and the deployment order.',
  MF_CONTRACT_MISMATCH: 'Exercise both rollout orders and preserve the previous export until old clients expire.',
}
const hints = {
  race: 'Replay requests in reverse order and compare pending, error and final data with the last intent.',
  rollout: 'Check compatibility of the deployed provider and consumer versions.',
  bundle: 'Inspect the entry and route budgets against the base build.',
  types: 'Run the project type check and inspect the first affected file.',
  tests: 'Reproduce the failing test in a disposable copy.',
  forms: 'Check the form with a keyboard and inspect validation messages and input labels.',
  source: 'Inspect the reported source location and its callers. Confirm the behavior in the application.',
}
const names = { api: 'API', meta:'Document settings', names:'Control names', recovery:'API recovery',
  responsive:'Mobile actions', mobileFlows:'Mobile task outcomes', runtime:'Page load', keyboard:'Keyboard access', types:'Type checks',
  rollout:'Release compatibility', race:'Request order', bundle:'Startup and routes' }
const title = s => names[s] || s.replaceAll('_',' ').replace(/^./, c => c.toUpperCase())
const esc = s => clean(String(s ?? '')).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')

const quantity = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
function reportLines(r) {
  const idx = r.evidence
  const lines = [
    ['h1', r.project],
    ['p', 'Frontend Review ' + r.version + '  /  ' + r.execution + '  /  exit ' + r.exitCode],
    ['code', (r.base?.slice(0,10) || 'Snapshot') + ' → ' + (r.head?.slice(0,10) || 'local files') +
      (r.dirty ? ' + local changes' : '')],
    ['p', quantity(idx.signals, 'signal') + ' in ' + quantity(idx.groups.length, 'group') + ' · ' +
      r.checks.filter(c => c.status === 'skip').length + ' of ' + r.checks.length + ' checks skipped'],
    ['p','Observed means directly measured. Inferred means a rule suggests a problem. Review means manual verification is essential. Skipped checks provide no assurance.'],
  ]
  if (r.omitted.length || r.impact?.unparsed?.length || r.impact?.truncated)
    lines.push(['p','Some files or import paths were omitted. Check the JSON coverage data.'])
  for (const check of r.checks) {
    const partial = check.details?.runs?.some(run => run.incomplete) || check.details?.skipped || check.details?.truncated
    lines.push(['h2', title(check.id) + ' · ' + check.status + (partial ? ' (partial)' : '')])
    const seen = new Set()
    for (const f of check.findings) {
      if (!seen.has(f.groupId)) {
        lines.push(['h3',[f.groupId, f.level, f.code, f.confidence].join(' · ')])
        lines.push(['p',guides[f.code] || hints[check.id] || title(String(f.code || check.id).toLowerCase()) +
          '. Verify the observed state against the working control. See the JSON trace for details.'])
        seen.add(f.groupId)
      }
      const m = f.measurement || {}
      lines.push(['code', [f.signalId, f.route, f.widths?.join('/') && f.widths.join('/') + ' px',
        f.file && f.file + (f.line ? ':'+f.line : ''), f.selector, m.tab && 'Tab '+m.tab,
        m.ratio && m.ratio + ':1 (minimum ' + m.minimum + ':1)', m.overflowPx && m.overflowPx + ' px overflow',
        f.flow, f.reason, f.recovery?.reason, f.recovery?.limited && 'limited exploration'].filter(Boolean).join(' · ')])
    }
    for (const run of check.details?.runs || []) {
      if (check.id === 'mobileFlows') {
        lines.push(['h3', [run.id, run.decision.state, run.decision.reason].join(' · ')],
          ['p','Fresh browser contexts and touch emulation. Only team QA can attest a physical clean install.'],
          ['code','Ready ' + run.ready + ' → visible ' + run.outcome])
        if (run.teamEvidence) lines.push(['code','Team record ' + run.teamEvidence.reference + ' · ' + run.teamEvidence.device])
        run.paths.forEach((steps, i) => lines.push(['code','Path ' + i + ' · ' + steps.map(step =>
          step.click ? 'activate ' + step.click : 'fill ' + step.fill + (step.enter ? ' + Enter' : '')).join(' → ')]))
        for (const a of run.attempts) lines.push(['code',[a.profile+' #'+a.repeat,'path '+a.path,a.result,
          a.failedAt && 'step '+a.failedAt,a.reason,a.limits?.join(', ')].filter(Boolean).join(' · ')])
        continue
      }
      if (run.replay?.total) lines.push(['p',run.replay.checked + '/' + run.replay.total +
        ' paths attempted in fresh contexts. Synthetic panel events and hit tests only. No final activation.'])
      if (run.unstable?.length) lines.push(['p',run.unstable.length+' links varied at the same width. These are not verified mobile alternatives.'])
      if (run.paths?.length) lines.push(['p',quantity(run.paths.length, 'alternative path')+' observed. Verify that each reaches the intended outcome.'])
      for (const path of (run.paths || []).slice(0,10)) {
        const selectors = [path.desktop, ...(path.via || []).map(x=>x.selector), path.target].filter(x=>typeof x==='string')
        if (selectors.length) lines.push(['code',selectors.join(' → ') + (path.replay ?
          ' · narrow ' + path.replay.narrow + ' · touch emulation ' + path.replay.touch : '')])
      }
    }
  }
  if (idx.screenshots.length) lines.push(['h2','Screenshots'],...idx.screenshots.map(f=>['a',f]))
  return lines
}

export function englishReport(report, directory, html = false) {
  const lines = reportLines(report)
  if (!html) return lines.map(([tag, value]) => (tag.startsWith('h') ? '\n' : '') + clean(value)).join('\n').trim()
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;">' +
    '<title>'+esc(report.project)+' · Frontend Review</title><style>body{margin:0 auto;padding:4vw;max-width:880px;color:#142738;font:17px/1.5 system-ui;overflow-wrap:anywhere}h1{font-size:clamp(28px,5vw,46px);margin:0}h2{border-top:1px solid #bccedd;padding-top:16px;margin-top:30px;font-size:21px}h3{font-size:16px;color:#155a53}code,a{display:block;color:#193e60;padding:8px 12px;background:#eff5fa;font-size:14px;margin:6px 0}</style><main>' +
    lines.map(([tag, value]) => {
      if (tag === 'a') {
        if (directory && /^[\w-]+(?:\/[\w-]+)*$/.test(directory) && /^[a-z0-9_-]+\.png$/i.test(value))
          return '<a href="./'+directory+'/'+value+'">'+esc(value)+'</a>'
        tag = 'code'
      }
      return '<'+tag+'>'+esc(value)+'</'+tag+'>'
    }).join('\n') + '</main></html>'
}
