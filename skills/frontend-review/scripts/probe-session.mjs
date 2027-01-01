import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { localFile } from './static-file.mjs'

// A secondary guard. Callers must also positively identify a supported, local action.
async function safe(locator) {
  return locator
    .evaluate(
      (el) => {
        const node = el.closest('a,button,input,[role=button],[role=menuitem]') || el
        if (
          node.closest(
            '[inert],[hidden],[disabled],[aria-disabled=true],[download],[formaction],[contenteditable=true]'
          )
        )
          return false
        const anchor = node.closest('a,area')
        if (
          anchor &&
          !/^(?:#|javascript:\s*void\s*\(\s*0\s*\)\s*;?)?$/i.test((anchor.getAttribute('href') || '').trim())
        )
          return false
        if (node.closest('[target]') && node.closest('[target]').getAttribute('target') !== '_self')
          return false
        const form = node.closest('form')
        if (
          form &&
          (form.querySelector('input[type=password],input[type=file],[autocomplete^=cc-]') ||
            (form.getAttribute('method') && !/^(get|dialog)$/i.test(form.getAttribute('method'))))
        )
          return false
        if (
          node.matches(
            'input[type=file],input[type=password],input[type=reset],input[type=image],input[type=tel],input[type=email]'
          )
        )
          return false
        const inline = [node.getAttribute('onclick'), node.getAttribute('onmousedown')].join(' ')
        const dismissOverlay =
          node.parentElement?.matches('dialog,[role=dialog],[aria-modal=true]') &&
          /^(close|закрыть|×|✕|✖|x)$/iu.test(
            (node.getAttribute('aria-label') || node.innerText || '').trim()
          ) &&
          /^this\.parentElement\.remove\(\);?$/u.test(inline.trim())
        if (
          !dismissOverlay &&
          /\b(?:delete|remove|publish|submit|pay|buy|checkout|transfer|send|destroy|save|reset|upload|download|logout|exit|subscribe|confirm|location|window\.open)\b/i.test(
            inline
          )
        )
          return false
        const text = [
          node.getAttribute('aria-label'),
          node.title,
          node.name,
          node.getAttribute('formaction'),
          node.getAttribute('data-action'),
          node.getAttribute('type') === 'submit' && node.getAttribute('value'),
          node.textContent,
          form?.getAttribute('action'),
        ]
          .filter(Boolean)
          .join(' ')
        return !/\b(delete|destroy|remove|publish|upload|download|share|transfer|send|charge|order|pay|buy|checkout|purchase|subscribe|save|reset|clear|erase|logout|exit|close account|sign ?(out|up|in)|log ?(out|in)|confirm purchase|connect|disconnect|grant|accept|authorize|invite|install|deploy|print)\b|удал|стереть|оплат|платёж|купить|оформить|подписа|сброс|очистить|авториз|войти|выйти|выход|сохранить|отправ|публиков|скачать|поделиться/i.test(
          text.replace(/[-_/]/g, ' ')
        )
      },
      undefined,
      { timeout: 950 }
    )
    .catch(() => false)
}

export function createProbeSession({
  browser,
  url,
  staticRoot,
  replay,
  evidence,
  width = 1366,
  touch = false,
  onLimit,
  group = 'run',
}) {
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !/^[a-z0-9-]+$/.test(group)
  )
    throw Error('Invalid offline probe target')
  let current,
    closed = false,
    pages = 0,
    shots = 0
  const files = []
  const pause = (page, ms = 160) => page.waitForTimeout(ms)
  const dispose = async () => {
    const previous = current
    current = null
    if (previous) await previous.close().catch(() => {})
  }
  async function fresh(handler) {
    await dispose()
    if (closed || ++pages > 12) throw Error('Probe context limit')
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      hasTouch: touch,
      isMobile: touch,
      serviceWorkers: 'block',
      acceptDownloads: false,
      permissions: [],
      reducedMotion: 'reduce',
    })
    if (closed) {
      await context.close()
      throw Error('Probe session closed')
    }
    current = context
    context.setDefaultTimeout(1550)
    context.setDefaultNavigationTimeout(5800)
    if (!context.routeWebSocket) throw Error('Missing Playwright WebSocket routing')
    await context.routeWebSocket('**/*', (ws) => {
      onLimit?.('socket')
      return ws.close()
    })
    let entry = true,
      count = 0
    // No continue/fallback on this context. Even same-origin requests cannot reach a server.
    await context.route('**/*', async (route) => {
      const req = route.request(),
        type = req.resourceType()
      try {
        const u = new URL(req.url())
        if (++count > 400 || u.origin !== url.origin || req.method() !== 'GET' || u.username || u.password)
          return await route.abort()
        if (type === 'document') {
          if (!entry || u.href !== url.href) return await route.abort()
          entry = false
        }
        if (handler && ['script', 'fetch', 'xhr'].includes(type) && (await handler(route))) return
        const resource = replay?.get(u.href)
        if (resource) return await route.fulfill(resource)
        const path = staticRoot && localFile(staticRoot, u.pathname)
        if (path) return await route.fulfill({ path })
        return await route.fulfill({ status: 404, body: '' })
      } catch {
        await route.abort().catch(() => {})
      }
    })
    const page = await context.newPage()
    if (onLimit) {
      page.on('requestfailed', () => onLimit('request'))
      page.on('response', r => { if (!r.ok()) onLimit('response') })
      page.on('pageerror', () => onLimit('script'))
      page.on('dialog', d => { onLimit('dialog'); void d.dismiss().catch(() => {}) })
      page.on('download', () => onLimit('download'))
    }
    context.on('page', (popup) => {
      if (popup !== page) onLimit?.('popup')
      if (popup !== page) void popup.close().catch(() => {})
    })
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    if (!response?.ok()) throw Error('Missing offline entry')
    await pause(page, 245)
    return page
  }
  async function shot(page, name) {
    if (!evidence || closed || shots >= 14 || !/^[a-z0-9_-]{1,72}$/i.test(name)) return null
    const file = 'probe-' + group + '-' + ++shots + '-' + name + '.png'
    try {
      mkdirSync(evidence, { recursive: true })
      const data = await page.screenshot({
        animations: 'disabled',
        timeout: 2400,
        maskColor: '#d8e2ee',
        mask: [page.locator('input,textarea,[contenteditable=true]')],
      })
      writeFileSync(join(evidence, file), data, { flag: 'wx' })
      files.push(file)
      return file
    } catch {
      return null
    }
  }
  return {
    fresh,
    url,
    safe,
    pause,
    width,
    shot,
    files,
    get pages() {
      return pages
    },
    async close() {
      closed = true
      await dispose()
    },
  }
}
