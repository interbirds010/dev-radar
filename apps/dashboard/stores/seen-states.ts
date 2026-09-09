import type { SeenStateInput, SeenStateOverviewResponse, SeenStateSnapshot } from '@dev-radar/shared'

export type SeenStateLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

export const useSeenStatesStore = defineStore('seen-states', () => {
  const config = useRuntimeConfig()
  const status = ref<SeenStateLoadStatus>('idle')
  const states = ref<SeenStateSnapshot[]>([])
  let generation = 0

  async function load(): Promise<void> {
    const current = ++generation
    status.value = 'loading'
    try {
      const response = await $fetch<SeenStateOverviewResponse>('/seen-states', {
        baseURL: config.public.agentBaseUrl, retry: 0, timeout: 10_000,
      })
      if (current !== generation) return
      states.value = response.states
      status.value = 'ready'
    } catch {
      if (current !== generation) return
      status.value = 'unavailable'
    }
  }

  async function save(projectId: string, input: SeenStateInput): Promise<SeenStateSnapshot> {
    const current = ++generation
    const previousStatus = status.value
    try {
      const response = await $fetch<{ state: SeenStateSnapshot }>(`/seen-states/${encodeURIComponent(projectId)}`, {
        method: 'PUT', body: input, baseURL: config.public.agentBaseUrl, retry: 0, timeout: 10_000,
      })
      if (current === generation) {
        states.value = [...states.value.filter(state => state.projectId !== projectId), response.state]
        status.value = 'ready'
      }
      return response.state
    } catch (error) {
      if (current === generation) status.value = previousStatus
      throw error
    }
  }

  function markUnavailable(): void { generation += 1; status.value = 'unavailable' }
  return { status, states, load, save, markUnavailable }
})
