import type { AgentHealth } from '@dev-radar/shared'

export type AgentConnectionStatus = 'checking' | 'connected' | 'disconnected'

export const useAgentStore = defineStore('agent', () => {
  const config = useRuntimeConfig()
  const status = ref<AgentConnectionStatus>('checking')
  const health = ref<AgentHealth | null>(null)
  const lastCheckedAt = ref<Date | null>(null)
  let pollingTimer: ReturnType<typeof setInterval> | undefined

  async function checkHealth(): Promise<void> {
    try {
      const response = await $fetch<AgentHealth>('/health', {
        baseURL: config.public.agentBaseUrl,
        retry: 0,
        timeout: 1800,
      })

      if (response.ok && response.service === 'dev-radar-agent') {
        health.value = response
        status.value = 'connected'
      } else {
        throw new Error('Unexpected agent response')
      }
    } catch {
      health.value = null
      status.value = 'disconnected'
    } finally {
      lastCheckedAt.value = new Date()
    }
  }

  function startPolling(): void {
    void checkHealth()
    pollingTimer ??= setInterval(() => void checkHealth(), 3000)
  }

  function stopPolling(): void {
    if (pollingTimer) clearInterval(pollingTimer)
    pollingTimer = undefined
  }

  return { status, health, lastCheckedAt, checkHealth, startPolling, stopPolling }
})
