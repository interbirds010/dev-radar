import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const fetchMock = vi.fn()
vi.stubGlobal('$fetch', fetchMock)
vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://127.0.0.1:47831' } }))
vi.stubGlobal('ref', ref)

describe('quick action client', () => {
  beforeEach(() => fetchMock.mockReset())

  it('sends only the projectId route and allowlisted action', async () => {
    fetchMock.mockResolvedValue({ ok: true, action: 'folder' })
    const { useQuickActions } = await import('./useQuickActions')
    const actions = useQuickActions(fetchMock)
    await actions.run('repo path', 'folder')
    expect(fetchMock).toHaveBeenCalledWith('/projects/repo%20path/actions/open', expect.objectContaining({
      method: 'POST', body: { action: 'folder' }, baseURL: 'http://127.0.0.1:47831',
    }))
    expect(actions.feedback.value).toEqual({ tone: 'success', message: '프로젝트 폴더 열기를 요청했습니다.' })
  })

  it('uses a fixed Korean error instead of exposing a raw server error', async () => {
    const { useQuickActions } = await import('./useQuickActions')
    const actions = useQuickActions(async () => { throw new Error('ENOENT C:\\Users\\secret') })
    await actions.run('repo', 'terminal')
    expect(actions.feedback.value).toEqual({ tone: 'error', message: '터미널을 열 수 없습니다.' })
  })

  it('copies exactly the displayed path without using the Agent', async () => {
    const write = vi.fn(async () => undefined)
    const { useQuickActions } = await import('./useQuickActions')
    const actions = useQuickActions(fetchMock)
    await actions.copyPath('C:\\DevRadar', write)
    expect(write).toHaveBeenCalledWith('C:\\DevRadar')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(actions.feedback.value?.tone).toBe('success')
  })
})
