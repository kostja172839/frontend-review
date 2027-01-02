const get = id => document.getElementById(id)
const group = name => document.querySelector('input[name="' + name + '"]:checked').value
function showAttempt() {
  const flow = group('flow')
  const width = group('width')
  const row = attempts[flow + width]
  const steps = flow === 'search' ? 'Search → Menu → About' : 'Menu → About'
  get('steps').textContent = steps
  const report = [width + ' pixels.', steps + '.']
  for (const build of ['before', 'after']) {
    const {passed, total, target, x, y} = row[build]
    const score = get(build)
    score.textContent = passed + ' / ' + total
    const img = get(build + '-img')
    img.src = build + '-' + flow + '-' + width + '.png'
    img.alt = 'Menu ' + build + ' the fix at ' + width + ' px. ' +
      (target === 'Search' ? 'The search field covers About.' : 'The About item is visible.')
    const marker = img.nextElementSibling
    marker.style.left = (100 * x / 390) + '%'
    marker.style.top = (100 * y / 272) + '%'
    const hit = get(build + '-hit')
    hit.textContent = target
    for (const el of [score.parentElement, marker, hit.previousElementSibling]) {
      el.classList.toggle('fail', passed !== total)
    }
    report.push(build + ' the fix, ' + passed + ' of ' + total + ' opened About.')
  }
  get('finding').textContent = flow === 'fresh'
    ? 'Both builds passed. A fresh page missed the bug.'
    : width === '1366'
      ? 'Both builds passed at desktop width, even with Search open.'
      : 'Step 3 failed on the old build. The search field covered About.'
  get('method').textContent = width === '390'
    ? 'Each build had two mouse attempts and two with touch emulation.'
    : 'Each build had two mouse attempts. The images show the top-left corner.'
  get('announcement').textContent = report.join(' ')
}
document.querySelector('.controls').addEventListener('change', showAttempt)
window.addEventListener('pageshow', showAttempt)
showAttempt()
get('points').addEventListener('click', event => {
  const show = event.currentTarget.getAttribute('aria-pressed') !== 'true'
  event.currentTarget.setAttribute('aria-pressed', String(show))
  document.querySelectorAll('.marker').forEach(el => { el.hidden = !show })
})
get('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(get('prompt').textContent)
    get('copy-status').textContent = 'Copied. Replace About and Search with your own controls.'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(get('prompt'))
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    get('copy-status').textContent = 'Prompt selected. Copy it using your keyboard or browser menu.'
  }
})
