import type { WorkContext, WorkContextOverviewResponse, WorkContextSaveInput } from '@dev-radar/shared'

export type WorkContextLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

export const useWorkContextsStore = defineStore('work-contexts', () => {
  const config = useRuntimeConfig()
  const status = ref<WorkContextLoadStatus>('idle')
  const contexts = ref<WorkContext[]>([])
  let generation = 0

  async function load(): Promise<void> {
    const current = ++generation
    status.value = 'loading'
    try {
      const response = await $fetch<WorkContextOverviewResponse>('/work-contexts', {
        baseURL: config.public.agentBaseUrl, retry: 0, timeout: 10_000,
      })
      if (current !== generation) return
      contexts.value = response.contexts
      status.value = 'ready'
    } catch {
      if (current !== generation) return
      status.value = 'unavailable'
    }
  }

  async function save(projectId: string, input: WorkContextSaveInput): Promise<WorkContext> {
    const current = ++generation
    const previousStatus = status.value
    status.value = 'loading'
    try {
      const response = await $fetch<{ context: WorkContext }>(`/work-contexts/${encodeURIComponent(projectId)}`, {
        method: 'PUT', body: input, baseURL: config.public.agentBaseUrl, retry: 0, timeout: 10_000,
      })
      if (current === generation) {
        contexts.value = [...contexts.value.filter(context => context.projectId !== projectId), response.context]
        status.value = 'ready'
      }
      return response.context
    } catch (error) {
      if (current === generation) status.value = previousStatus
      throw error
    }
  }

  async function remove(projectId: string): Promise<void> {
    const current = ++generation
    const previousStatus = status.value
    status.value = 'loading'
    try {
      await $fetch(`/work-contexts/${encodeURIComponent(projectId)}`, {
        method: 'DELETE', baseURL: config.public.agentBaseUrl, retry: 0, timeout: 10_000,
      })
      if (current === generation) {
        contexts.value = contexts.value.filter(context => context.projectId !== projectId)
        status.value = 'ready'
      }
    } catch (error) {
      if (current === generation) status.value = previousStatus
      throw error
    }
  }

  function markUnavailable(): void { generation += 1; status.value = 'unavailable' }
  return { status, contexts, load, save, remove, markUnavailable }
})
