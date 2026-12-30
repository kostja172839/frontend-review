// Synthetic user action. A remote reports a selection, the host opens the order.
const send = {
  r1: (id, onSelect) => onSelect({ orderId: id }),
  r2: (id, onSelect) => onSelect({ order: { id } }),
}
const read = {
  h1: (payload) => payload.orderId,
  bridge: (payload) => payload.order?.id ?? payload.orderId,
  h2: (payload) => payload.order?.id,
}

export default {
  hosts: Object.keys(read),
  remotes: Object.keys(send),
  probe(host, remote) {
    const visits = []
    const select = (payload) => {
      const id = read[host](payload)
      if (id !== undefined) visits.push('/orders/' + encodeURIComponent(id))
    }
    send[remote]('0042', select)
    send[remote]('A/B', select)
    return visits.length === 2 && visits[0] === '/orders/0042' && visits[1] === '/orders/A%2FB'
  },
  // These gates model retirement of previous builds. They do not enforce it.
  windows: [
    { name: 'Совместимый host', hosts: ['h1', 'bridge'], remotes: ['r1'] },
    { name: 'После ухода h1', hosts: ['bridge'], remotes: ['r1', 'r2'] },
    { name: 'После ухода r1', hosts: ['bridge', 'h2'], remotes: ['r2'] },
    { name: 'Откат host', hosts: ['h2', 'bridge'], remotes: ['r2'] },
    { name: 'После ухода h2', hosts: ['bridge'], remotes: ['r2', 'r1'] },
    { name: 'После ухода r2', hosts: ['bridge', 'h1'], remotes: ['r1'] },
  ],
}
