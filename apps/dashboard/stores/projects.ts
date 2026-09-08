import type { GitHubOverviewResponse, ProjectOverviewResponse } from '@dev-radar/shared'

export type ProjectLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

export const useProjectsStore = defineStore('projects', () => {
  const config = useRuntimeConfig()
  const status = ref<ProjectLoadStatus>('idle')
  const discovery = ref<ProjectOverviewResponse | null>(null)
  const githubStatus = ref<ProjectLoadStatus>('idle')
  const githubOverview = ref<GitHubOverviewResponse | null>(null)
  const lastUpdatedAt = ref<Date | null>(null)
  const githubUpdatedAt = ref<Date | null>(null)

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
      void loadGitHub(force)
    } catch {
      discovery.value = null
      status.value = 'unavailable'
    }
  }

  async function loadGitHub(force = false): Promise<void> {
    githubStatus.value = 'loading'
    try {
      githubOverview.value = await $fetch<GitHubOverviewResponse>('/github-overview', {
        baseURL: config.public.agentBaseUrl,
        query: force ? { refresh: '1' } : undefined,
        retry: 0,
        timeout: 30_000,
      })
      githubStatus.value = 'ready'
      githubUpdatedAt.value = new Date()
    } catch {
      githubOverview.value = null
      githubStatus.value = 'unavailable'
    }
  }

  function markUnavailable(): void {
    discovery.value = null
    githubOverview.value = null
    status.value = 'unavailable'
    githubStatus.value = 'unavailable'
  }

  return {
    status,
    discovery,
    githubStatus,
    githubOverview,
    lastUpdatedAt,
    githubUpdatedAt,
    loadProjects,
    loadGitHub,
    markUnavailable,
  }
})
