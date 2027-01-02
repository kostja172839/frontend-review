#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
// Keep the historical demo in the distribution only. The installed skill
// has no project identifiers, special selectors or repository-specific defaults.
const demo = (name) => fileURLToPath(new URL('./examples/split-studio/' + name, import.meta.url))
const preset = {
  flag: 'split-studio',
  project: 'Split Studio · FinalSDUI',
  help: 'повторить пилот FinalSDUI на 50ecc09',
  head: '50ecc094fdab00d8f474f0f6334fd16a35332006',
  base: 'a34bf61b9c91b09c6ee7c3d6b45211c3dd146967',
  race: demo('race.mjs'),
  rollout: demo('rollout.mjs'),
  note: 'Пилот по закреплённым исходникам. Эффект предпросмотра из App.tsx проверен с управляемыми ответами без DOM. Файлы connector-data.ts и demo-connector.tsx одинаковы в обеих ревизиях. Проверены обработчики close и viewDocument с подменой JSX и регистрации, без настоящего сервера и развёрнутых микрофронтендов.',
}

async function main(args) {
  const [command, ...rest] = args
  if (command === 'install') {
    const { installCli } = await import('./install.mjs')
    return installCli(rest, { repo: '.', agent: 'codex' })
  }
  if (command === 'setup-ci') {
    const { setupCli } = await import('./setup-ci.mjs')
    return setupCli(rest, '.')
  }
  if (command === 'demo') {
    const { runDemo } = await import('./demo.mjs')
    return runDemo(rest)
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log([
      'frontend-review                                      Static source review in the current directory',
      'frontend-review --extended --lang en --out review.html',
      'frontend-review demo --lang en                       Offline example with three failures (exit 1)',
      'frontend-review install [--agent codex] [--repo .]   Preview a project skill. Add --write to install.',
      'frontend-review setup-ci [--repo .]                  Preview GitHub Actions files. Add --write to install.',
      '',
    ].join('\n'))
  }
  const { cli } = await import('./skills/frontend-review/scripts/frontend-review.mjs')
  return cli(args, preset, { sourceByDefault: true })
}

process.exitCode = await main(process.argv.slice(2))
