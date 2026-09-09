import type { GitRecentCommitsResponse } from '@dev-radar/shared'

export function useRecentCommits() {
  const config = useRuntimeConfig()
  const status = ref<'idle' | 'loading' | 'ready' | 'unavailable'>('idle')
  const response = ref<GitRecentCommitsResponse | null>(null)
  let generation = 0

  async function load(projectId: string): Promise<void> {
    const current = ++generation
    status.value = 'loading'
    response.value = null
    try {
      const result = await $fetch<GitRecentCommitsResponse>(`/projects/${encodeURIComponent(projectId)}/recent-commits`, {
        baseURL: config.public.agentBaseUrl,
        retry: 0,
        timeout: 8_000,
      })
      if (current !== generation) return
      response.value = result
      status.value = 'ready'
    } catch {
      if (current !== generation) return
      status.value = 'unavailable'
    }
  }

  function reset(): void {
    generation += 1
    status.value = 'idle'
    response.value = null
  }

  return { status, response, load, reset }
}
