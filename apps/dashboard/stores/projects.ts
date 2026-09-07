import type { ProjectDiscoveryResponse } from '@dev-radar/shared'

export type ProjectLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

export const useProjectsStore = defineStore('projects', () => {
  const config = useRuntimeConfig()
  const status = ref<ProjectLoadStatus>('idle')
  const discovery = ref<ProjectDiscoveryResponse | null>(null)

  async function loadProjects(): Promise<void> {
    status.value = 'loading'

    try {
      discovery.value = await $fetch<ProjectDiscoveryResponse>('/projects', {
        baseURL: config.public.agentBaseUrl,
        retry: 0,
        timeout: 15_000,
      })
      status.value = 'ready'
    } catch {
      discovery.value = null
      status.value = 'unavailable'
    }
  }

  function markUnavailable(): void {
    discovery.value = null
    status.value = 'unavailable'
  }

  return { status, discovery, loadProjects, markUnavailable }
})
