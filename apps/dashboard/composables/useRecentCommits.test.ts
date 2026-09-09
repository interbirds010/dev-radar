import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useRecentCommits } from './useRecentCommits'

describe('recent commits loader', () => {
  beforeEach(() => {
    vi.stubGlobal('ref', <T>(value: T) => ({ value }))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://agent.test' } }))
  })

  it('loads only the selected project and resets safely', async () => {
    const fetchMock = vi.fn(async () => ({ repositoryId: 'repo a', status: 'available', commits: [] }))
    vi.stubGlobal('$fetch', fetchMock)
    const loader = useRecentCommits()
    await loader.load('repo a')
    expect(fetchMock).toHaveBeenCalledWith('/projects/repo%20a/recent-commits', expect.objectContaining({ timeout: 8_000 }))
    expect(loader.status.value).toBe('ready')
    loader.reset()
    expect(loader.response.value).toBeNull()
    expect(loader.status.value).toBe('idle')
  })
})
