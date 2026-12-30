// Standalone example. In a real adapter import your own search controller.
function makeSearch(load) {
  let version = 0
  const state = { result: null, loading: false, failure: null }
  async function search(key) {
    const mine = ++version
    state.loading = true
    state.failure = null
    try {
      const value = await load(key)
      if (mine === version) state.result = value
    } catch (error) {
      if (mine === version) state.failure = error
    } finally {
      if (mine === version) state.loading = false
    }
  }
  return { search, state }
}

export default {
  create(request) {
    const ui = makeSearch(request)
    return {
      search: (key) => ui.search(key),
      read: () => ({
        value: ui.state.result,
        loading: ui.state.loading,
        error: Boolean(ui.state.failure),
      }),
    }
  },
}
