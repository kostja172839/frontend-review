// Compare the same disclosure twice. Only fail scripts seen loading successfully
// just after that disclosure in a clean control. Never fail the entry script.
async function candidates(page) {
  return page.evaluate(() => {
    const path = (node) => {
      const parts = []
      for (let e = node; e && e !== document.body; e = e.parentElement) {
        if (!e.parentElement || parts.length > 22) return ''
        parts.unshift(':nth-child(' + (1 + [...e.parentElement.children].indexOf(e)) + ')')
      }
      return 'body > ' + parts.join(' > ')
    }
    const seen = new Set(),
      found = []
    const choices = document.querySelectorAll(
      '[role=tab],button,[role=button],summary,[aria-controls],h2,h3,h4,h5'
    )
    for (const child of [...choices].slice(0, 260)) {
      let el = child
      if (child.matches('h2,h3,h4,h5')) {
        el = child.closest('[role=tab],button,[role=button],[aria-controls]') || child.parentElement
        if (
          !el ||
          getComputedStyle(el).cursor !== 'pointer' ||
          el.querySelector('input,textarea,select,form,a[href]')
        )
          continue
      }
      if (
        seen.has(el) ||
        el.closest('form,[aria-selected=true],[aria-expanded=true],[hidden],[aria-disabled=true],[inert]') ||
        el.matches(':disabled') ||
        !el.getClientRects().length ||
        getComputedStyle(el).visibility !== 'visible'
      )
        continue
      seen.add(el)
      const label = (el.getAttribute('aria-label') || el.innerText || el.title || '').trim()
      if (
        !label ||
        label.length > 56 ||
        /[0-9@<>:\/]|^(?:run|create|generate|start|execute|load|open file|add|запустить|выполнить|создать|загрузить)\b/i.test(
          label
        )
      )
        continue
      const type =
        /\b(?:query|editor|advanced|analysis|visuali[sz]ation|preview|charts?|statistics|reports?|settings|preferences|options|details|filters?|insights?|dashboard|source|layout)\b|запрос|редактор|настройки|статистика|график|диаграмм|предпросмотр|параметры|отчёт|представление/i.test(
          label
        )
      const tab = el.matches('[role=tab]') && !!el.closest('[role=tablist]')
      if (!type && !tab) continue
      const selector = path(el)
      if (selector) found.push({ selector, type: type ? 'panel' : 'tab' })
    }
    return found.sort((a, b) => Number(a.type === 'tab') - Number(b.type === 'tab'))
  })
}

async function visibleState(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText.trim() || ''
    const controls = [
      ...document.querySelectorAll(
        'button,a[href],input,textarea,canvas,select,[role=button],[role=tab],img,video'
      ),
    ].filter((el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible').length
    return {
      blank: !text && !controls,
      feedback:
        /error|failed|unable|retry|try again|недоступ|ошиб|не удалось|повторить/i.test(text) ||
        !!document.querySelector('[role=alert]')?.innerText.trim(),
      controls,
      text,
    }
  })
}
async function trial(ctx, action, block) {
  const loaded = new Set()
  let armed = false,
    denied = 0,
    errors = 0,
    missing = 0
  const p = await ctx.fresh(async (route) => {
    if (!armed || route.request().resourceType() !== 'script' || !block?.has(route.request().url()))
      return false
    denied++
    await route.fulfill({ status: 503, contentType: 'text/javascript', body: '' })
    return true
  })
  const loc = p.locator(action.selector)
  if (!(await loc.isVisible()) || !(await ctx.safe(loc))) return
  const actual = (await candidates(p)).find((x) => x.selector === action.selector)
  if (!actual) return
  const before = await visibleState(p)
  if (before.blank) return
  p.on('pageerror', () => {
    if (armed) errors++
  })
  p.on('response', (r) => {
    if (!armed || r.request().resourceType() !== 'script' || new URL(r.url()).origin !== ctx.url.origin)
      return
    if (r.ok()) loaded.add(r.url())
    else missing++
  })
  armed = true
  await loc.click({ timeout: 1100 })
  await ctx.pause(p, 420)
  const after = await visibleState(p)
  if (!block) {
    if (
      missing ||
      !loaded.size ||
      errors ||
      after.blank ||
      (before.controls === after.controls && before.text === after.text)
    )
      return
    return { loaded, shot: await ctx.shot(p, 'module-control') }
  }
  if (!denied) return
  await ctx.pause(p, 460)
  const final = await visibleState(p)
  return {
    denied,
    blank: final.blank,
    errors,
    feedback: final.feedback && !before.feedback,
    shot: await ctx.shot(p, 'module-fault'),
  }
}

export async function probeChunks(ctx) {
  const found = await candidates(await ctx.fresh())
  const findings = [],
    cases = []
  let missed = 0
  for (const action of found.slice(0, 6)) {
    if (cases.length >= 3) break
    try {
      const control = await trial(ctx, action)
      if (!control) continue
      // Isolate failures: do not black out unrelated scripts loaded at the same time.
      for (const [index, script] of [...control.loaded].slice(0, 3).entries()) {
        if (cases.length >= 3 || ctx.pages >= 12) break
        const fault = await trial(ctx, action, new Set([script]))
        if (!fault) {
          missed++
          continue
        }
        cases.push({
          selector: action.selector,
          chunks: control.loaded.size,
          scriptNumber: index + 1,
          control: control.shot,
          ...fault,
        })
        if (fault.blank || (fault.errors && !fault.feedback)) {
          findings.push({
            code: fault.blank ? 'MODULE_BLANK' : 'MODULE_EXCEPTION',
            selector: action.selector,
            level: fault.blank ? 'error' : 'warning',
            message: fault.blank
              ? 'Отказ динамического JS-модуля оставил пустой экран. В контроле та же панель открылась.'
              : 'Ошибка загрузки JS-модуля привела к исключению без распознанного сообщения для пользователя.',
            steps:
              'Открыть указанный элемент. В чистом профиле повторить действие с HTTP 503 для отдельного скрипта по порядку ответа в контроле (№ ' +
              (index + 1) +
              '). Сравнить с успешным открытием.',
            fix: 'Перехватить отказ импорта внутри панели. Оставить доступ к остальному экрану и предложить повтор без потери данных.',
          })
          break
        }
      }
    } catch (e) {
      if (process.env.FR_BUILD_DEBUG === '1') console.error('module probe', e)
      missed++
    }
  }
  return {
    modules: {
      tested: cases.length,
      findings,
      details: {
        candidates: found.length,
        limited: found.length > 6 || cases.length === 3,
        missed,
        cases,
      },
    },
  }
}
