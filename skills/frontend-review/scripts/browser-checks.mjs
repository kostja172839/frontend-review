import { observeFocus } from './browser-witness.mjs'

// Playwright owns the page and its network policy. Never return DOM text,
// raw attributes, URLs, CSS class names, or input values to the report.
const roles = [
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'img',
]

// Runs in the page. Return only constant rule identifiers, structural selectors
// and numeric measurements. A short sample keeps large pages reviewable.
function inspectDom(unnamed) {
  const groups = {}
  for (const id of ['layout', 'names', 'images', 'contrast', 'keyboard', 'meta']) {
    groups[id] = { tested: 0, count: 0, issues: [] }
  }
  function selector(node) {
    if (!node || node.getRootNode() !== document) return undefined
    const path = []
    for (let n = node; n && n !== document.documentElement; n = n.parentElement) {
      if (path.length >= 24) return undefined
      const tag =
        /^(body|main|section|header|footer|article|form|label|ul|li|p|a|div|span|input|img|button|svg|h[1-6]|nav|textarea|select)$/.test(
          n.localName
        )
          ? n.localName
          : ''
      path.push(tag + ':nth-child(' + (Array.prototype.indexOf.call(n.parentElement.children, n) + 1) + ')')
    }
    return ['html', ...path.reverse()].join(' > ')
  }
  function issue(id, code, node, n, threshold) {
    const group = groups[id]
    group.count++
    if (group.issues.length < 6) group.issues.push({ code, selector: selector(node), n, threshold })
  }
  function rendered(el) {
    if (el.closest('[hidden],[inert],[aria-hidden="true"]')) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible'
  }

  const root = document.documentElement,
    body = document.body
  const w = root.clientWidth
  groups.meta.tested++
  if (!document.title.trim()) issue('meta', 'NO_TITLE', root)
  if (!root.lang.trim()) issue('meta', 'NO_LANG', root)
  const viewport = document.querySelector('meta[name="viewport" i]')
  if (!viewport?.content.trim()) issue('meta', 'NO_VIEWPORT', root)
  else if (/(?:^|[,;\s])user-scalable\s*=\s*(no|0)(?=$|[,;\s])/i.test(viewport.content)) {
    issue('meta', 'ZOOM_DISABLED', viewport)
  }

  groups.layout.tested++
  const scroller = document.scrollingElement ?? root
  const extra = scroller.scrollWidth - w
  const clip = /^(hidden|clip)$/
  const effective = getComputedStyle(root).overflowX === 'visible' && body ? body : root
  if (extra > 1 && w > 0 && !clip.test(getComputedStyle(effective).overflowX)) {
    let candidate = root
    for (const node of document.querySelectorAll('body *')) {
      const r = node.getBoundingClientRect()
      if ((r.right <= w + 1 && r.left >= -1) || !rendered(node)) continue
      let inside = false
      for (let p = node.parentElement; p && p !== body; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') {
          inside = true
          break
        }
      }
      if (!inside) {
        candidate = node
        break
      }
    }
    issue('layout', 'HORIZONTAL_SCROLL', candidate, Math.round(extra))
  }

  const controls =
    'button,a[href],input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=textbox],[role=switch],[role=checkbox],[role=radio],[role=slider],[role=combobox],[role=listbox],[role=spinbutton],[role=searchbox]'
  const allControls = Array.from(document.querySelectorAll(controls))
  const candidates = allControls.filter(rendered)
  groups.names.tested = candidates.length
  for (const node of unnamed) {
    if (!rendered(node)) continue
    if (node.matches('img,[role=img]')) {
      if (node.getAttribute('alt') === '' && !node.hasAttribute('role')) continue
      issue('images', 'IMAGE_NAME', node)
    } else if (node.matches(controls)) {
      // Playwright also exposes inline SVG icons as implicit images.
      // Test their parent controls for a name, never the glyph as a field.
      issue(
        'names',
        node.matches('a[href],[role=link]')
          ? 'LINK_NAME'
          : node.matches(
                'button,[role=button],input[type=button],input[type=submit],input[type=reset],input[type=image]'
              )
            ? 'BUTTON_NAME'
            : 'FIELD_NAME',
        node
      )
    }
  }
  for (const img of document.querySelectorAll('img,[role=img]')) {
    if (!rendered(img)) continue
    groups.images.tested++
    if (img instanceof HTMLImageElement && img.complete && img.currentSrc && !img.naturalWidth)
      issue('images', 'BROKEN_IMAGE', img)
  }

  // Contrast of real text on a solid, determinate background. Omit complex
  // blending, overlays and pseudo-elements instead of assuming white.
  function rgb(value) {
    const match = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(value)
    return match && [+match[1], +match[2], +match[3], Number(match[4] ?? 1)]
  }
  function luminance(channels) {
    const linear = channels
      .slice(0, 3)
      .map((n) => (n / 255 <= 0.04045 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4))
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
  }
  function surface(el, x, y) {
    let bg
    for (let p = el; p; p = p.parentElement) {
      const style = getComputedStyle(p)
      if (
        style.opacity !== '1' ||
        style.filter !== 'none' ||
        style.mixBlendMode !== 'normal' ||
        style.maskImage !== 'none' ||
        style.backdropFilter !== 'none'
      )
        return
      if (bg) continue
      if (style.backgroundImage !== 'none' || style.boxShadow.includes('inset')) return
      if (
        ['::before', '::after'].some(
          (pseudo) => !['none', 'normal'].includes(getComputedStyle(p, pseudo).content)
        )
      )
        return
      const color = rgb(style.backgroundColor)
      if (!color || (color[3] !== 0 && color[3] !== 1)) return
      if (color[3] === 1) bg = { color, owner: p }
    }
    for (const target of document.elementsFromPoint(x, y)) {
      if (!target.contains(el)) return
      if (target === bg?.owner) break
    }
    if (bg) return bg.color
    if (['normal', 'light', 'only light'].includes(getComputedStyle(root).colorScheme)) return [255, 255, 255]
  }
  const seen = new Set(),
    range = document.createRange()
  const walker = document.createTreeWalker(body ?? root, NodeFilter.SHOW_TEXT)
  let visited = 0
  for (let node = walker.nextNode(); node && ++visited <= 4000 && seen.size < 300; node = walker.nextNode()) {
    const el = node.parentElement
    if (
      seen.has(el) ||
      !node.nodeValue.trim() ||
      !(el instanceof HTMLElement) ||
      el.closest('script,style,noscript,textarea,select,[disabled],[aria-disabled=true],[contenteditable]')
    )
      continue
    // Color-font glyphs need an image measurement. Keep monochrome symbols,
    // numbers and mixed labels in scope. Separators between links have no
    // text of their own and must not hide another text node of this element.
    const value = node.nodeValue.trim()
    if (!value.includes('\uFE0E') &&
        /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\u200D\uFE0F\s])+$/u.test(value)) continue
    if (/^[•·‧⋅|｜]+$/u.test(value) && el.querySelector('a[href]')) continue
    range.selectNodeContents(node)
    // A wrapped text range's bounding box can include unrelated backgrounds.
    const r = Array.from(range.getClientRects()).find(box =>
      box.width && box.height && box.x + box.width / 2 >= 0 && box.x + box.width / 2 < w &&
      box.y + box.height / 2 >= 0 && box.y + box.height / 2 < root.clientHeight)
    if (!r) continue
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    if (
      !r.width ||
      !r.height ||
      x < 0 ||
      y < 0 ||
      x >= w ||
      y >= root.clientHeight ||
      document.elementFromPoint(x, y) !== el
    )
      continue
    if (!rendered(el)) continue
    const style = getComputedStyle(el)
    if (
      style.textShadow !== 'none' ||
      parseFloat(style.webkitTextStrokeWidth) > 0 ||
      style.webkitTextFillColor !== style.color
    )
      continue
    const fg = rgb(style.color),
      bg = surface(el, x, y)
    if (!fg || !bg || !fg[3]) continue
    seen.add(el)
    groups.contrast.tested++
    const a = luminance(fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3])))
    const b = luminance(bg)
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const size = parseFloat(style.fontSize)
    const min = size >= 24 || (parseInt(style.fontWeight, 10) >= 700 && size >= 18.6666) ? 3 : 4.5
    if (ratio < min) issue('contrast', 'LOW_CONTRAST', el, Math.floor(ratio * 100) / 100, min)
  }

  for (const el of candidates) {
    if (
      el.matches('[role=button],[role=link]') &&
      el.tabIndex < 0 &&
      !el.hasAttribute('tabindex') &&
      !el.closest(
        'button,a[href],:disabled,[aria-disabled=true],[role=toolbar],[role=grid],[role=menu],[role=listbox],[contenteditable]'
      )
    ) {
      issue('keyboard', 'CUSTOM_TAB', el)
    }
  }
  // aria-hidden can remove an otherwise keyboard-reachable control from
  // the accessibility tree. Keep it in the keyboard sample.
  const focusables = allControls.filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      !el.closest('[hidden],[inert]') &&
      el.getClientRects().length &&
      getComputedStyle(el).visibility === 'visible'
  )
  return { groups, tabCount: Math.min(6, focusables.length + (focusables.length ? 1 : 0)) }
}

// Move focus only with Tab. A missing CSS outline alone is not evidence:
// custom focus rings may use a shadow, a parent, or a pseudo-element.
function inspectFocus() {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  if (!el || el === document.body || el === document.documentElement) return null
  if (el.closest('[aria-hidden=true]')) return 'HIDDEN_FOCUS'
  for (let p = el; p; p = p.parentElement) {
    if (getComputedStyle(p).opacity === '0') return 'INVISIBLE_FOCUS'
  }
  const r = el.getBoundingClientRect()
  if (!r.width || !r.height || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight)
    return 'INVISIBLE_FOCUS'
  if (el.tabIndex > 0) return 'TAB_ORDER'
  return 'visible'
}

const titles = {
  layout: 'Ширина страницы',
  names: 'Доступные имена',
  images: 'Изображения',
  contrast: 'Контраст текста',
  keyboard: 'Клавиатура и фокус',
  meta: 'Параметры документа',
}
const rules = {
  HORIZONTAL_SCROLL: [
    'Страница шире области просмотра',
    'Проверьте минимальную ширину элементов и перенос длинных строк. Ограничьте прокрутку широких таблиц их контейнерами.',
  ],
  BUTTON_NAME: [
    'У кнопки нет доступного имени.',
    'Добавьте видимую подпись или aria-label для кнопки с иконкой.',
  ],
  LINK_NAME: [
    'У ссылки нет доступного имени.',
    'Опишите назначение ссылки текстом или через aria-labelledby.',
  ],
  FIELD_NAME: [
    'У элемента формы нет доступного имени.',
    'Свяжите поле с подписью через label или aria-labelledby.',
  ],
  IMAGE_NAME: [
    'У изображения нет доступного имени.',
    'Для содержательного изображения опишите смысл в alt. Декоративному задайте alt="".',
    'warning',
  ],
  BROKEN_IMAGE: [
    'Изображение не загрузилось.',
    'Проверьте путь, формат и доступность ресурса в тестовой среде.',
    'warning',
  ],
  LOW_CONTRAST: [
    'Контраст текста ниже ориентира',
    'Измените цвет текста или фона и повторите замер. Проверьте фон вручную при наложении слоёв.',
    'warning',
  ],
  NO_TITLE: ['Заголовок документа пуст.', 'Задайте title, различимый среди открытых вкладок.', 'warning'],
  NO_LANG: ['Язык документа не указан.', 'Укажите язык основного содержимого в html lang.', 'warning'],
  NO_VIEWPORT: [
    'Нет настройки viewport.',
    'Для мобильной версии проверьте meta viewport с width=device-width.',
    'warning',
  ],
  ZOOM_DISABLED: [
    'В viewport запрещено масштабирование.',
    'Разрешите пользователям увеличивать страницу.',
    'warning',
  ],
  NO_TAB: [
    'Не удалось перевести фокус на элементы управления.',
    'Проверьте обработчики Tab и порядок обхода вручную.',
    'warning',
  ],
  HIDDEN_FOCUS: [
    'Фокус попал в элемент, скрытый от вспомогательных технологий.',
    'Проверьте aria-hidden. Для недоступной части интерфейса используйте inert.',
  ],
  INVISIBLE_FOCUS: [
    'Элемент в фокусе прозрачен или за пределами экрана.',
    'Проверьте видимость фокуса после прокрутки и завершения анимации.',
    'warning',
  ],
  TAB_ORDER: [
    'Положительный tabindex меняет естественный порядок обхода.',
    'Проверьте порядок фокуса и используйте порядок DOM без положительного tabindex.',
    'warning',
  ],
  CUSTOM_TAB: [
    'У пользовательской кнопки или ссылки нет перехода по Tab.',
    'Используйте нативный элемент управления или проверьте клавиатурное управление компонента.',
    'warning',
  ],
}

function result(id, group) {
  const findings = group.issues.map(({ code, selector, n, threshold, step }) => {
    const [label, fix, level = 'error'] = rules[code]
    const message =
      code === 'HORIZONTAL_SCROLL'
        ? label + ' на ' + n + ' CSS-пикс.'
        : code === 'LOW_CONTRAST'
          ? label +
            ' (' +
            String(n).replace('.', ',') +
            ':1 при минимуме ' +
            String(threshold).replace('.', ',') +
            ':1).'
          : label
    const steps = step
      ? 'После открытия страницы проверьте фокус на шаге № ' + step + ' при обходе клавишей Tab.'
      : id === 'layout'
        ? 'Проверьте горизонтальную прокрутку документа при той же ширине окна.'
        : selector
          ? 'Найдите указанный элемент в инспекторе браузера при той же ширине окна.'
          : undefined
    const measurement = code === 'LOW_CONTRAST' ? { ratio: n, minimum: threshold } :
      code === 'HORIZONTAL_SCROLL' ? { overflowPx: n } : step ? { tab: step } : undefined
    return { code, message, level, fix, ...(measurement ? { measurement } : {}), ...(selector ? { selector } : {}), ...(steps ? { steps } : {}) }
  })
  const status = findings.some((f) => f.level === 'error')
    ? 'fail'
    : findings.length
      ? 'warn'
      : group.tested
        ? 'pass'
        : 'skip'
  const unit =
    id === 'keyboard'
      ? 'Нажатий Tab'
      : id === 'contrast'
        ? 'Измерено участков текста'
        : id === 'images' || id === 'names'
          ? 'Проверено элементов'
          : 'Проверено страниц'
  const summary =
    status === 'skip'
      ? 'Нет подходящих объектов для проверки.'
      : unit +
        ' — ' +
        group.tested +
        '. Замечаний — ' +
        group.count +
        (group.count > findings.length ? '. Показаны первые ' + findings.length + '.' : '.')
  return { id, title: titles[id], status, findings, summary,
    ...(group.indirect ? { details: { indirectFocus: group.indirect } } : {}) }
}

export async function inspectPage(page, { width, route } = {}) {
  // Dimensions and route are owned by the caller. Probe the actual page,
  // including cases where mobile layout width differs from device width.
  const empty = roles
    .map((role) => page.getByRole(role, { name: '', exact: true }))
    .reduce((left, right) => left.or(right))
  const { groups, tabCount } = await empty.evaluateAll(inspectDom)
  const keyboard = groups.keyboard
  let reached = false
  for (let step = 1; step <= tabCount; step++) {
    const witness = await page.evaluateHandle(observeFocus)
    await page.keyboard.press('Tab')
    await page.waitForTimeout(60)
    let code = await page.evaluate(inspectFocus)
    if (code === 'INVISIBLE_FOCUS') {
      await page.waitForTimeout(95)
      code = await page.evaluate(inspectFocus)
      if (code === 'INVISIBLE_FOCUS' && await witness.evaluate(check => check()).catch(() => false)) {
        code = 'visible'
        keyboard.indirect = (keyboard.indirect || 0) + 1
      }
    }
    await witness.dispose().catch(() => {})
    keyboard.tested++
    if (code) reached = true
    if (code && code !== 'visible' && !keyboard.issues.some((f) => f.code === code)) {
      keyboard.issues.push({ code, step })
      keyboard.count++
    }
  }
  if (tabCount && !reached) {
    keyboard.issues.push({ code: 'NO_TAB', step: tabCount })
    keyboard.count++
  }
  return Object.keys(titles).map((id) => result(id, groups[id]))
}
