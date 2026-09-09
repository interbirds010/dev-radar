import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { GitPushPreview } from '@dev-radar/shared'

vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://127.0.0.1:47831' } }))
vi.stubGlobal('ref', ref)

const preview: GitPushPreview = {
  projectId: 'repo id', projectName: 'DevRadar', branch: 'main', currentHeadSha: 'b'.repeat(40), currentHeadShortSha: 'bbbbbbb',
  upstream: 'origin/main', remoteHeadSha: 'a'.repeat(40), remoteHeadShortSha: 'aaaaaaa', ahead: 1, behind: 0,
  commitsToPush: [{ sha: 'b'.repeat(40), shortSha: 'bbbbbbb', subject: 'Revert "Change"', committedAt: '2026-09-09T00:00:00Z' }],
  canPush: true, blocker: null,
}

describe('safe Git push client', () => {
  it('loads a fresh preview by project ID', async () => {
    const request = vi.fn(async () => preview)
    const { useSafeGitPush } = await import('./useSafeGitPush')
    const push = useSafeGitPush(request)
    await push.load('repo id')
    expect(request).toHaveBeenCalledWith('/projects/repo%20id/git/push-preview', expect.objectContaining({ method: 'GET', retry: 0 }))
    expect(push.preview.value).toEqual(preview)
  })

  it('executes with exactly the two preview SHAs', async () => {
    const result = { ok: true, projectId: preview.projectId, branch: 'main', upstream: 'origin/main', localHeadSha: preview.currentHeadSha,
      localHeadShortSha: 'bbbbbbb', remoteHeadSha: preview.currentHeadSha, remoteHeadShortSha: 'bbbbbbb' }
    const request = vi.fn(async (path: string) => path.includes('push-preview') ? preview : result)
    const { useSafeGitPush } = await import('./useSafeGitPush')
    const push = useSafeGitPush(request)
    await push.load(preview.projectId)
    await push.execute()
    expect(request).toHaveBeenLastCalledWith('/projects/repo%20id/git/push', expect.objectContaining({
      method: 'POST', body: { expectedHeadSha: preview.currentHeadSha, expectedRemoteHeadSha: preview.remoteHeadSha }, retry: 0,
    }))
    expect(push.result.value).toEqual(result)
  })

  it('does not execute blocked previews and never displays raw server messages', async () => {
    const blocked = { ...preview, canPush: false, blocker: 'local_behind' as const }
    const request = vi.fn(async () => blocked)
    const { useSafeGitPush } = await import('./useSafeGitPush')
    const push = useSafeGitPush(request)
    await push.load(preview.projectId)
    expect(await push.execute()).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)

    const failing = useSafeGitPush(async () => { throw { data: { error: { code: 'push_failed', message: 'C:\\secret token' } } } })
    await failing.load(preview.projectId)
    expect(failing.errorMessage.value).toContain('GitHub에 반영하지 못했습니다.')
    expect(failing.errorMessage.value).not.toContain('secret')
  })
})
