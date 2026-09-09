import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { GitRevertPreview } from '@dev-radar/shared'

vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://127.0.0.1:47831' } }))
vi.stubGlobal('ref', ref)

const preview: GitRevertPreview = {
  projectId: 'repo id', projectName: 'DevRadar', branch: 'main', currentHeadSha: 'b'.repeat(40), currentHeadShortSha: 'bbbbbbb',
  targetCommitSha: 'a'.repeat(40), targetCommitShortSha: 'aaaaaaa', targetCommitSubject: 'Target', targetCommitCommittedAt: '2026-09-09T00:00:00Z',
  workingTreeClean: true, conflicted: 0, upstream: null, canRevert: true, blocker: null,
}

describe('safe Git revert client', () => {
  it('loads a preview by projectId and selected full SHA', async () => {
    const request = vi.fn(async () => preview)
    const { useSafeGitRevert } = await import('./useSafeGitRevert')
    const revert = useSafeGitRevert(request)
    await revert.load('repo id', preview.targetCommitSha)
    expect(request).toHaveBeenCalledWith(`/projects/repo%20id/git/revert-preview/${preview.targetCommitSha}`, expect.objectContaining({ method: 'GET' }))
    expect(revert.preview.value).toEqual(preview)
  })

  it('executes with exactly targetCommitSha and preview expectedHeadSha', async () => {
    const result = { ok: true, revertedCommitSha: preview.targetCommitSha, newHeadSha: 'c'.repeat(40), newHeadShortSha: 'ccccccc', newCommitSubject: 'Revert "Target"' }
    const request = vi.fn(async (path: string) => path.includes('revert-preview') ? preview : result)
    const { useSafeGitRevert } = await import('./useSafeGitRevert')
    const revert = useSafeGitRevert(request)
    await revert.load(preview.projectId, preview.targetCommitSha)
    await revert.execute()
    expect(request).toHaveBeenLastCalledWith('/projects/repo%20id/git/revert', expect.objectContaining({
      method: 'POST', body: { targetCommitSha: preview.targetCommitSha, expectedHeadSha: preview.currentHeadSha },
    }))
    expect(revert.result.value).toEqual(result)
  })

  it('does not execute a blocked preview or expose raw server errors', async () => {
    const blocked = { ...preview, canRevert: false, blocker: 'dirty_working_tree' as const }
    const request = vi.fn(async () => blocked)
    const { useSafeGitRevert } = await import('./useSafeGitRevert')
    const revert = useSafeGitRevert(request)
    await revert.load(preview.projectId, preview.targetCommitSha)
    expect(await revert.execute()).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)

    const failing = useSafeGitRevert(async () => { throw { data: { error: { code: 'repository_changed', message: 'C:\\secret' } } } })
    await failing.load(preview.projectId, preview.targetCommitSha)
    expect(failing.errorMessage.value).toBe('Preview 이후 repository HEAD가 변경되었습니다. Preview를 다시 확인하세요.')
    expect(failing.errorMessage.value).not.toContain('secret')
  })
})
