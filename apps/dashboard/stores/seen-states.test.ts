import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeenStateInput, SeenStateSnapshot } from '@dev-radar/shared'

const input: SeenStateInput = {
  headSha: 'a', branch: 'main', workingTreeClean: true, changedFileCount: 0,
  runtimeStatus: 'stopped', healthStatus: 'healthy', githubStatus: 'unsupported',
  ciStatus: null, reviewRequestedCount: null, ahead: null, behind: null,
}
const snapshot: SeenStateSnapshot = { projectId: 'repo', seenAt: '2026-09-09T00:00:00Z', ...input }

describe('seen states store', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('ref', <T>(value: T) => ({ value }))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://agent.test' } }))
    vi.stubGlobal('defineStore', (_id: string, setup: () => unknown) => () => setup())
  })

  it('loads baselines without updating them during repeated polling or refresh', async () => {
    const fetchMock = vi.fn(async (_path: string, _options?: { method?: string }) => ({ schemaVersion: 1, states: [snapshot] }))
    vi.stubGlobal('$fetch', fetchMock)
    const { useSeenStatesStore } = await import('./seen-states')
    const store = useSeenStatesStore() as unknown as { states: { value: SeenStateSnapshot[] }, load: () => Promise<void> }
    await store.load()
    await store.load()
    expect(store.states.value).toEqual([snapshot])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true)
  })

  it('updates a baseline only through an explicit save', async () => {
    const fetchMock = vi.fn(async (_path: string, options?: { method?: string }) => {
      if (options?.method === 'PUT') return { state: snapshot }
      return { schemaVersion: 1, states: [] }
    })
    vi.stubGlobal('$fetch', fetchMock)
    const { useSeenStatesStore } = await import('./seen-states')
    const store = useSeenStatesStore() as unknown as { states: { value: SeenStateSnapshot[] }, save: (id: string, value: SeenStateInput) => Promise<SeenStateSnapshot> }
    await store.save('repo', input)
    expect(store.states.value).toEqual([snapshot])
    expect(fetchMock).toHaveBeenCalledWith('/seen-states/repo', expect.objectContaining({ method: 'PUT', body: input }))
  })
})
