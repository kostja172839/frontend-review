// An evidence tier describes the observation, not the probability of a defect.
// Group only one changing position in a repeated DOM structure. No raw text,
// URL, screenshot bytes or accessible names are required.
const measured = new Set([
  'LOW_CONTRAST', 'HORIZONTAL_SCROLL', 'MOBILE_MENU_CLIPPED', 'MOBILE_PANEL_CLIPPED',
  'FIELD_NAME', 'LINK_NAME', 'BUTTON_NAME', 'IMAGE_NAME', 'NO_LANG', 'ZOOM_DISABLED',
  'NO_TITLE', 'NO_VIEWPORT', 'HIDDEN_FOCUS', 'TAB_ORDER', 'NO_TAB', 'PAGE_EXCEPTION',
])
function confidence(f) {
  if (f.advisory || f.code === 'BLOCKED_REQUEST') return 'review'
  if (measured.has(f.code)) return 'observed'
  return 'inferred'
}

function samePattern(a, b) {
  if (!a || !b || a.length > 1500 || b.length > 1500) return false
  const indices = /:nth-child\(\d+\)/g
  if (a.replace(indices, '*') !== b.replace(indices, '*')) return false
  const left = a.match(indices) || []
  const right = b.match(indices) || []
  return left.length === right.length && left.filter((x, i) => x !== right[i]).length <= 1
}

export function evidenceIndex(checks, shots = []) {
  const groups = []
  let signals = 0
  for (const [ci, check] of checks.entries()) {
    const byKey = new Map()
    for (const [fi, f] of check.findings.entries()) {
      const id = 'C' + (ci + 1) + '-F' + (fi + 1)
      signals++
      const key = JSON.stringify([f.code, f.route, f.level, f.message, f.file, f.line])
      const list = byKey.get(key) || []
      let group
      if (f.selector && !f.recovery && !f.advisory && check.findings.length < 200)
        group = list.find(g => g.selectors.every(s => samePattern(s, f.selector)))
      if (!group) {
        group = { id: 'G' + (groups.length + 1), check: check.id, code: f.code, members: [], selectors: [] }
        list.push(group)
        byKey.set(key, list)
        groups.push(group)
      }
      group.members.push(id)
      if (f.selector) group.selectors.push(f.selector)
      f.signalId = id
      f.groupId = group.id
      f.confidence = confidence(f)
      if (f.route && f.widths) {
        const scope = /^(recovery|gateway|empty)$/.test(check.id) ? check.id : null
        const files = shots.filter(file => f.widths.some(width =>
          file === f.capture || file === f.route + '-' + width + '.png' ||
          (scope === 'recovery' && file === f.route + '-offline-' + width + '.png') ||
          (scope === 'gateway' && file === f.route + '-gateway-' + width + '.png') ||
          (scope === 'empty' && file.startsWith(f.route + '-empty-') && file.endsWith('-' + width + '.png')) ||
          (check.id === 'responsive' && file.startsWith(f.route + '-panel-') && file.endsWith('-' + width + '.png'))))
        if (files.length) f.screenshots = files
      }
    }
  }
  return { signals, groups: groups.map(({ selectors, ...g }) => g), screenshots: shots }
}
