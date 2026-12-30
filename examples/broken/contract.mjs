// Removed the bridge, so existing tabs still running h1 can meet r2.
import transition from '../rollout.mjs'
export default {
  hosts: ['h1', 'h2'],
  remotes: ['r1', 'r2'],
  probe: transition.probe,
}
