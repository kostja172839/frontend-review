// Separate worker for time limits and clean CLI output. Only use trusted adapters.
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import { reviewRace } from './race.mjs'
import { reviewRollout } from './rollout.mjs'
const { profile, adapter, id } = workerData
try {
  if (!adapter && id === 'race') {
    const { autoRace } = await import('./auto-race.mjs')
    parentPort.postMessage({ result: await autoRace(profile) })
  } else {
    const factory = (await import(pathToFileURL(adapter))).default
    const test = typeof factory === 'function' ? await factory(profile) : factory
    if (!test || typeof test !== 'object') throw Error()
    const check = id === 'race' ? reviewRace : reviewRollout
    const result = await check({ files: [], changes: [], [id]: test })
    parentPort.postMessage({ result })
  }
} catch {
  parentPort.postMessage({ failed: true })
}
