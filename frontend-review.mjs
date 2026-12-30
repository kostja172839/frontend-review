#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { cli } from './skills/frontend-review/scripts/frontend-review.mjs'
// Keep the historical demo in the distribution only. The installed skill
// has no project identifiers, special selectors or repository-specific defaults.
const demo = (name) => fileURLToPath(new URL('./examples/split-studio/' + name, import.meta.url))
process.exitCode = await cli(process.argv.slice(2), {
  flag: 'split-studio',
  project: 'Split Studio · FinalSDUI',
  help: 'повторить пилот FinalSDUI на 50ecc09',
  head: '50ecc094fdab00d8f474f0f6334fd16a35332006',
  base: 'a34bf61b9c91b09c6ee7c3d6b45211c3dd146967',
  race: demo('race.mjs'),
  rollout: demo('rollout.mjs'),
  note: 'Пилот по закреплённым исходникам. Эффект предпросмотра из App.tsx проверен с управляемыми ответами без DOM. Файлы connector-data.ts и demo-connector.tsx одинаковы в обеих ревизиях. Проверены обработчики close и viewDocument с подменой JSX и регистрации, без настоящего сервера и развёрнутых микрофронтендов.',
})
