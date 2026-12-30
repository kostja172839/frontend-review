import { pathToFileURL } from 'node:url'
import { render } from './summary.mjs'

export const marker = '<!-- frontend-review:summary:v1 -->'
const fail = () => {
  throw Error('Не удалось обновить комментарий Frontend Review.')
}
const own = (c) =>
  c?.user?.login === 'github-actions[bot]' &&
  c.user.type === 'Bot' &&
  typeof c.body === 'string' &&
  c.body.startsWith(marker + '\n')

export async function publish({ repository, number, head, payload, token }, request = fetch) {
  if (
    !token ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
    repository.split('/').some((s) => s === '.' || s === '..') ||
    !/^[1-9]\d{0,11}$/.test(String(number))
  )
    fail()
  const body = marker + '\n' + render(payload, head)
  const call = async (path, method = 'GET') => {
    const result = await request('https://api.github.com/repos/' + repository + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify({ body }) }),
    })
    if (!result.ok) fail()
    if (method === 'GET') return result.json()
  }
  const route = '/issues/' + number + '/comments'
  let prior
  for (let page = 1; page <= 50; page++) {
    const comments = await call(route + '?per_page=100&page=' + page)
    if (!Array.isArray(comments)) fail()
    prior = comments.find(own)
    if (prior || comments.length < 100) break
    if (page === 50) fail()
  }
  // Avoid overwriting a newer run or commenting on a closed or forked PR.
  const current = await call('/pulls/' + number)
  if (current?.state !== 'open' || current.head?.sha !== head || current.head.repo?.full_name !== repository)
    return 'skipped'
  if (prior?.body === body) return 'unchanged'
  if (prior) {
    if (!Number.isSafeInteger(prior.id) || prior.id < 1) fail()
    await call('/issues/comments/' + prior.id, 'PATCH')
    return 'updated'
  }
  await call(route, 'POST')
  return 'created'
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const e = process.env
    await publish({
      repository: e.GITHUB_REPOSITORY,
      number: e.FR_PR,
      head: e.FR_HEAD,
      payload: JSON.parse(e.FR_PAYLOAD),
      token: e.GITHUB_TOKEN,
    })
  } catch {
    // Never log headers, GitHub responses or the supplied payload.
    console.error('Ошибка публикации сводки. Проверьте права GitHub Actions.')
    process.exitCode = 1
  }
}
