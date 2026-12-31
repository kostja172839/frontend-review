// Called last on a disposable, network-guarded small-screen page. A different
// heading, scroll offset or active class by itself does not prove a transition.
function slideTrack({ selector, name, pair }) {
  const unobstructed = () =>
    !document.body.isContentEditable &&
    !document.querySelector('dialog[open],[aria-modal=true],[role=menu]:not([hidden])')
  const clean = () => document.activeElement === document.body && unobstructed()
  if (!unobstructed()) return null
  const path = (node) => {
    const parts = []
    for (; node.parentElement; node = node.parentElement)
      parts.unshift(
        ':nth-child(' + (Array.prototype.indexOf.call(node.parentElement.children, node) + 1) + ')'
      )
    return 'html > ' + parts.join(' > ')
  }
  const editing =
    'form,input,textarea,select,[contenteditable],[role=slider],[role=spinbutton],[role=textbox]'
  const box = (el) => el.getBoundingClientRect()
  const label = (el) => (el.getAttribute('aria-label') || el.title || el.textContent).trim().toLowerCase()
  const active = (el) =>
    el.matches('[aria-current=true],[aria-selected=true]') ||
    /(?:^|[\s_-])(?:present|active|current)(?:\s|$)/i.test(el.className)
  const button = document.querySelector(selector)
  let root,
    items,
    vertical = false
  if (button && label(button) === name && button.matches('button,[role=button]')) {
    root = button.parentElement
    const peers = [...root.children].filter((el) => el.matches('button,[role=button]'))
    if (!['next slide', 'previous slide'].every((s) => peers.filter((el) => label(el) === s).length === 1))
      return null
    for (const action of pair) {
      const peer = document.querySelector(action.selector)
      if (!peers.includes(peer) || label(peer) !== action.name || box(peer).width || box(peer).height)
        return null
    }
    const tracks = [...root.children].filter(
      (el) =>
        el.children.length >= 2 &&
        el.children.length <= 100 &&
        [...el.children].every(
          (c) =>
            c.matches('[aria-roledescription=slide i]') || /(?:^|[\s_-])slide(?:$|[\s_-])/i.test(c.className)
        )
    )
    if (tracks.length !== 1) return null
    items = [...tracks[0].children]
  } else {
    // When controls are removed, require their presentation ancestor at the
    // same structural path, a snap track, and a distinct active slide in it.
    if (button || pair.some((p) => document.querySelector(p.selector))) return null
    const ancestor = selector.split(' > ').slice(0, -2).join(' > ')
    const decks = document.querySelectorAll('[role=application],[aria-roledescription=carousel i]')
    if (decks.length !== 1) return null
    root = decks[0]
    // A scrollbar can replace controls before a full-screen presentation.
    // Only allow this sibling shift for a single full-viewport application.
    if (
      path(root) !== ancestor &&
      (root.parentElement !== document.body ||
        document.querySelector(ancestor)?.parentElement !== document.body ||
        Math.abs(box(root).width - innerWidth) > 2 ||
        Math.abs(box(root).height - innerHeight) > 2)
    )
      return null
    const tracks = [...root.querySelectorAll('[class~="slides"],[aria-roledescription=slides i]')]
    if (tracks.length !== 1 || tracks[0].children.length > 200) return null
    items = [...tracks[0].children].filter((c) => {
      const r = box(c)
      return (
        getComputedStyle(c).scrollSnapAlign !== 'none' &&
        r.height >= innerHeight * 0.8 &&
        r.width >= innerWidth * 0.8 &&
        c.querySelector('section,[aria-roledescription=slide i]')
      )
    })
    if (items.length < 2) return null
    vertical = true
  }
  if (root.closest(editing) || (!vertical && root.querySelector(editing))) return null
  // The earlier Tab audit can leave a passive link focused several pages
  // down the deck. Never clear focus from a form, widget or editor.
  const focused = document.activeElement
  if (focused !== document.body) {
    if (
      !focused?.matches('a[href]:not([role],[onblur],[onfocusout],[aria-haspopup],[aria-controls])') ||
      focused.closest(editing + ',[role=dialog],[role=toolbar],[role=tablist],[role=menu],[role=grid]')
    )
      return null
    HTMLElement.prototype.blur.call(focused)
    if (!clean()) return null
  }
  if (vertical && name === 'next slide')
    items[0].scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })
  if (!vertical) root.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  const marker = (el) => (vertical ? el.querySelector('section,[aria-roledescription=slide i]') : el)
  const current = () => {
    if (
      !clean() ||
      !root.isConnected ||
      (!vertical && root.querySelector(editing)) ||
      items.some((n) => !root.contains(n))
    )
      return null
    const r = box(root)
    const x = Math.floor(r.x + r.width / 2)
    const y = Math.floor(vertical ? innerHeight / 2 : r.y + r.height / 2)
    const top = document.elementFromPoint(x, y)
    const selected = items.filter((n) => marker(n) && active(marker(n)))
    const item = selected[0]
    if (selected.length !== 1 || !item.contains(top) || top.closest(editing) || item.querySelector(editing))
      return null
    const slide = marker(item)
    if (
      !slide.contains(top) ||
      slide.closest('[inert],[hidden],[aria-hidden=true i]') ||
      !slide.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return null
    const img = slide.querySelector('img')
    if (!(slide.innerText.trim() || (img?.naturalWidth && box(img).width))) return null
    return { index: items.indexOf(item), target: path(slide), vertical, x, y }
  }
  return { current }
}

export async function probeSlides(page, pending, stopped) {
  const wanted = pending.filter(
    (p) =>
      /^(next|previous) slide$/.test(p.name) && /^html(?: > :nth-child\([1-9]\d*\)){3,}$/.test(p.selector)
  )
  if (
    !wanted.length ||
    wanted.length > 2 ||
    new Set(wanted.map((p) => p.name)).size !== wanted.length ||
    stopped()
  )
    return []
  const actions = []
  let track
  try {
    const first = wanted.find((p) => p.name === 'next slide') || wanted[0]
    const direction = first.name === 'next slide' ? 1 : -1
    if (
      wanted.some(
        (p) =>
          p.selector.slice(0, p.selector.lastIndexOf(' > ')) !==
          first.selector.slice(0, first.selector.lastIndexOf(' > '))
      )
    )
      return []
    track = await page.evaluateHandle(slideTrack, { ...first, pair: wanted })
    const read = () => track.evaluate((ref) => ref?.current())
    await page.waitForTimeout(140)
    if (stopped()) return []
    const before = await read()
    if (!before || stopped()) return []
    const move = async (delta) => {
      if (before.vertical) {
        await page.mouse.move(before.x, before.y)
        if (stopped() || !(await read()) || stopped()) return null
        await page.mouse.wheel(0, delta * (page.viewportSize().height + 10))
      } else {
        await page.keyboard.press(delta > 0 ? 'ArrowRight' : 'ArrowLeft')
      }
      await page.waitForTimeout(520)
      return stopped() ? null : await read()
    }
    const next = await move(direction)
    if (!next || next.index !== before.index + direction || before.target === next.target || stopped())
      return []
    const back = await move(-direction)
    if (!back || before.index !== back.index || before.target !== back.target || stopped()) return []
    for (const action of wanted) {
      actions.push({
        selector: action.selector,
        method: (before.vertical ? 'scroll-' : 'key-') + (action.name === 'next slide' ? 'next' : 'prev'),
        target: action === first ? next.target : back.target,
      })
    }
    return stopped() ? [] : actions
  } catch {
    return []
  } finally {
    await track?.dispose().catch(() => {})
  }
}
