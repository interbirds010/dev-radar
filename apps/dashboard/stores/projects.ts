import type {
  GitHubOverviewResponse,
  ProjectHealthOverviewResponse,
  ProjectOverviewResponse,
} from '@dev-radar/shared'

export type ProjectLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

export const useProjectsStore = defineStore('projects', () => {
  const config = useRuntimeConfig()
  const status = ref<ProjectLoadStatus>('idle')
  const discovery = ref<ProjectOverviewResponse | null>(null)
  const githubStatus = ref<ProjectLoadStatus>('idle')
  const githubOverview = ref<GitHubOverviewResponse | null>(null)
  const healthStatus = ref<ProjectLoadStatus>('idle')
  const healthOverview = ref<ProjectHealthOverviewResponse | null>(null)
  const lastUpdatedAt = ref<Date | null>(null)
  const githubUpdatedAt = ref<Date | null>(null)
  let loadGeneration = 0

  async function loadProjects(force = false): Promise<void> {
    const generation = ++loadGeneration
    status.value = 'loading'

    try {
      const nextDiscovery = await $fetch<ProjectOverviewResponse>('/projects', {
        baseURL: config.public.agentBaseUrl,
        query: force ? { refresh: '1' } : undefined,
        retry: 0,
        timeout: 15_000,
      })
      if (generation !== loadGeneration) return
      discovery.value = nextDiscovery
      status.value = 'ready'
      lastUpdatedAt.value = new Date()
      healthOverview.value = null
      healthStatus.value = 'loading'
      void loadGitHub(force, generation).then(() => loadHealth(generation))
    } catch {
      if (generation !== loadGeneration) return
      discovery.value = null
      status.value = 'unavailable'
    }
  }

  async function loadHealth(generation = loadGeneration): Promise<void> {
    if (generation !== loadGeneration) return
    healthStatus.value = 'loading'
    try {
      const nextHealth = await $fetch<ProjectHealthOverviewResponse>('/project-health', {
        baseURL: config.public.agentBaseUrl,
        retry: 0,
        timeout: 30_000,
      })
      if (generation !== loadGeneration) return
      healthOverview.value = nextHealth
      healthStatus.value = 'ready'
    } catch {
      if (generation !== loadGeneration) return
      healthOverview.value = null
      healthStatus.value = 'unavailable'
    }
  }

  async function loadGitHub(force = false, generation = loadGeneration): Promise<void> {
    if (generation !== loadGeneration) return
    githubStatus.value = 'loading'
    try {
      const nextGitHub = await $fetch<GitHubOverviewResponse>('/github-overview', {
        baseURL: config.public.agentBaseUrl,
        query: force ? { refresh: '1' } : undefined,
        retry: 0,
        timeout: 30_000,
      })
      if (generation !== loadGeneration) return
      githubOverview.value = nextGitHub
      githubStatus.value = 'ready'
      githubUpdatedAt.value = new Date()
    } catch {
      if (generation !== loadGeneration) return
      githubOverview.value = null
      githubStatus.value = 'unavailable'
    }
  }

  function markUnavailable(): void {
    loadGeneration += 1
    discovery.value = null
    githubOverview.value = null
    healthOverview.value = null
    status.value = 'unavailable'
    githubStatus.value = 'unavailable'
    healthStatus.value = 'unavailable'
  }

  return {
    status,
    discovery,
    githubStatus,
    githubOverview,
    healthStatus,
    healthOverview,
    lastUpdatedAt,
    githubUpdatedAt,
    loadProjects,
    loadGitHub,
    loadHealth,
    markUnavailable,
  }
})
