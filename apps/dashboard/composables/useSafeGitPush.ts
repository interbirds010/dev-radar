import { ref } from 'vue'
import type { GitPushPreview, GitPushSuccess } from '@dev-radar/shared'

type Request = (path: string, options: Record<string, unknown>) => Promise<unknown>

export function useSafeGitPush(request: Request = $fetch) {
  const preview = ref<GitPushPreview | null>(null)
  const previewStatus = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const executeStatus = ref<'idle' | 'running' | 'succeeded' | 'failed'>('idle')
  const errorMessage = ref<string | null>(null)
  const result = ref<GitPushSuccess | null>(null)
  const config = useRuntimeConfig()

  async function load(projectId: string): Promise<void> {
    reset()
    previewStatus.value = 'loading'
    try {
      preview.value = await request(`/projects/${encodeURIComponent(projectId)}/git/push-preview`, {
        baseURL: config.public.agentBaseUrl,
        method: 'GET',
        retry: 0,
        timeout: 25_000,
      }) as GitPushPreview
      previewStatus.value = 'ready'
    } catch (caught) {
      previewStatus.value = 'failed'
      errorMessage.value = safeErrorMessage(caught, 'Push Preview를 준비할 수 없습니다.')
    }
  }

  async function execute(): Promise<GitPushSuccess | null> {
    if (!preview.value?.canPush || executeStatus.value === 'running') return null
    executeStatus.value = 'running'
    errorMessage.value = null
    try {
      result.value = await request(`/projects/${encodeURIComponent(preview.value.projectId)}/git/push`, {
        baseURL: config.public.agentBaseUrl,
        method: 'POST',
        body: {
          expectedHeadSha: preview.value.currentHeadSha,
          expectedRemoteHeadSha: preview.value.remoteHeadSha,
        },
        retry: 0,
        timeout: 30_000,
      }) as GitPushSuccess
      executeStatus.value = 'succeeded'
      return result.value
    } catch (caught) {
      executeStatus.value = 'failed'
      errorMessage.value = safeErrorMessage(caught, 'GitHub에 반영하지 못했습니다.')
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
    detached_head: 'Detached HEAD 상태에서는 push할 수 없습니다.',
    dirty_working_tree: 'Working tree가 clean하지 않아 push할 수 없습니다.',
    git_conflict: 'Git conflict가 있어 push할 수 없습니다.',
    operation_in_progress: '다른 Git 작업이 진행 중이어서 push할 수 없습니다.',
    upstream_missing: '현재 branch에 설정된 upstream이 없습니다.',
    remote_unavailable: '원격 branch의 현재 상태를 확인할 수 없습니다.',
    remote_branch_missing: '설정된 원격 branch가 없어 push할 수 없습니다.',
    nothing_to_push: 'GitHub에 반영할 local commit이 없습니다.',
    local_behind: '원격 branch보다 뒤에 있어 push할 수 없습니다.',
    push_not_fast_forward: 'Fast-forward가 확인되지 않아 push를 차단했습니다.',
    preview_required: 'Push Preview가 만료되었거나 유효하지 않습니다. 다시 확인하세요.',
    repository_changed: 'Preview 이후 local repository 또는 upstream이 변경되었습니다.',
    remote_changed: 'Preview 이후 원격 branch 상태가 변경되었습니다.',
    push_unavailable: 'Push 결과를 안전하게 확인할 수 없습니다.',
    push_failed: 'GitHub에 반영하지 못했습니다. 원격 branch 상태가 변경되었거나 push 권한이 없을 수 있습니다.',
  }
  return typeof code === 'string' ? messages[code] ?? fallback : fallback
}
