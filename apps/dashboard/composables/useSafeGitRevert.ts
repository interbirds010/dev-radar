import { ref } from 'vue'
import type { GitRevertPreview, GitRevertSuccess } from '@dev-radar/shared'

type Request = (path: string, options: Record<string, unknown>) => Promise<unknown>

export function useSafeGitRevert(request: Request = $fetch) {
  const preview = ref<GitRevertPreview | null>(null)
  const previewStatus = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const executeStatus = ref<'idle' | 'running' | 'succeeded' | 'failed'>('idle')
  const errorMessage = ref<string | null>(null)
  const result = ref<GitRevertSuccess | null>(null)
  const config = useRuntimeConfig()

  async function load(projectId: string, targetCommitSha: string): Promise<void> {
    reset()
    previewStatus.value = 'loading'
    try {
      preview.value = await request(
        `/projects/${encodeURIComponent(projectId)}/git/revert-preview/${encodeURIComponent(targetCommitSha)}`,
        { baseURL: config.public.agentBaseUrl, method: 'GET', retry: 0, timeout: 15_000 },
      ) as GitRevertPreview
      previewStatus.value = 'ready'
    } catch (caught) {
      previewStatus.value = 'failed'
      errorMessage.value = safeErrorMessage(caught, '되돌리기 Preview를 준비할 수 없습니다.')
    }
  }

  async function execute(): Promise<GitRevertSuccess | null> {
    if (!preview.value?.canRevert || executeStatus.value === 'running') return null
    executeStatus.value = 'running'
    errorMessage.value = null
    try {
      result.value = await request(`/projects/${encodeURIComponent(preview.value.projectId)}/git/revert`, {
        baseURL: config.public.agentBaseUrl,
        method: 'POST',
        body: { targetCommitSha: preview.value.targetCommitSha, expectedHeadSha: preview.value.currentHeadSha },
        retry: 0,
        timeout: 20_000,
      }) as GitRevertSuccess
      executeStatus.value = 'succeeded'
      return result.value
    } catch (caught) {
      executeStatus.value = 'failed'
      errorMessage.value = safeErrorMessage(caught, '새 revert commit을 생성하지 못했습니다.')
      return null
    }
  }

  function reset(): void {
    preview.value = null
    previewStatus.value = 'idle'
    executeStatus.value = 'idle'
    errorMessage.value = null
    result.value = null
  }

  return { preview, previewStatus, executeStatus, errorMessage, result, load, execute, reset }
}

function safeErrorMessage(caught: unknown, fallback: string): string {
  const code = typeof caught === 'object' && caught !== null && 'data' in caught
    ? (caught as { data?: { error?: { code?: unknown } } }).data?.error?.code
    : null
  const messages: Record<string, string> = {
    invalid_commit_sha: '올바른 commit SHA가 아닙니다.',
    git_unavailable: 'Git 상태를 확인할 수 없습니다.',
    target_not_found: '선택한 commit을 찾을 수 없습니다.',
    target_not_recent: '최근 Git 활동에서 선택할 수 없는 commit입니다.',
    target_not_ancestor: '현재 branch history에 포함되지 않은 commit입니다.',
    merge_commit_unsupported: 'Merge commit 되돌리기는 지원하지 않습니다.',
    repository_changed: 'Preview 이후 repository HEAD가 변경되었습니다. Preview를 다시 확인하세요.',
    dirty_working_tree: 'Working tree가 clean하지 않아 되돌릴 수 없습니다.',
    git_conflict: 'Git conflict가 있어 되돌릴 수 없습니다.',
    detached_head: 'Detached HEAD 상태에서는 되돌릴 수 없습니다.',
    operation_in_progress: '다른 Git 작업이 진행 중이어서 되돌릴 수 없습니다.',
    revert_failed: '새 revert commit을 생성하지 못했습니다.',
    revert_conflict_aborted: '충돌이 발생해 revert를 중단하고 원래 상태로 복구했습니다.',
    revert_abort_failed: 'Repository 복구를 확인하지 못했습니다. 직접 Git 상태를 확인하세요.',
  }
  return typeof code === 'string' ? messages[code] ?? fallback : fallback
}
