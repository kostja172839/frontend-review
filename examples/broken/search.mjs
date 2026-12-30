// Deliberately wrong: every response can overwrite the latest result.
export function searchController(request) {
  const state = { value: null, loading: false, error: false }
  return {
    async search(key) {
      state.loading = true
      state.error = false
      try {
        state.value = await request(key)
      } catch {
        state.error = true
      } finally {
        state.loading = false
      }
    },
    read() {
      return { ...state }
    },
  }
}
export default { create: searchController }
