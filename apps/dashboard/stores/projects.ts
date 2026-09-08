import type { ProjectOverviewResponse } from '@dev-radar/shared'

export type ProjectLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

export const useProjectsStore = defineStore('projects', () => {
  const config = useRuntimeConfig()
  const status = ref<ProjectLoadStatus>('idle')
  const discovery = ref<ProjectOverviewResponse | null>(null)
  const lastUpdatedAt = ref<Date | null>(null)

  async function loadProjects(force = false): Promise<void> {
    status.value = 'loading'

    try {
      discovery.value = await $fetch<ProjectOverviewResponse>('/projects', {
        baseURL: config.public.agentBaseUrl,
        query: force ? { refresh: '1' } : undefined,
        retry: 0,
        timeout: 15_000,
      })
      status.value = 'ready'
      lastUpdatedAt.value = new Date()
    } catch {
      discovery.value = null
      status.value = 'unavailable'
    }
  }

  function markUnavailable(): void {
    discovery.value = null
    status.value = 'unavailable'
  }

  return { status, discovery, lastUpdatedAt, loadProjects, markUnavailable }
})
