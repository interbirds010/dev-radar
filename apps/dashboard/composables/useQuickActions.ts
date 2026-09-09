import { ref } from 'vue'
import type { ProjectOpenAction } from '@dev-radar/shared'

export type QuickActionUiAction = ProjectOpenAction | 'copy-path'
type QuickActionRequest = (path: string, options: Record<string, unknown>) => Promise<unknown>

export function useQuickActions(request: QuickActionRequest = $fetch) {
  const activeAction = ref<QuickActionUiAction | null>(null)
  const feedback = ref<{ tone: 'success' | 'error', message: string } | null>(null)
  const config = useRuntimeConfig()

  async function run(projectId: string, action: ProjectOpenAction): Promise<void> {
    if (activeAction.value) return
    activeAction.value = action
    feedback.value = null
    try {
      await request(`/projects/${encodeURIComponent(projectId)}/actions/open`, {
        baseURL: config.public.agentBaseUrl,
        method: 'POST',
        body: { action },
        retry: 0,
        timeout: 8_000,
      })
      feedback.value = { tone: 'success', message: successMessage(action) }
    } catch {
      feedback.value = { tone: 'error', message: failureMessage(action) }
    } finally {
      activeAction.value = null
    }
  }

  async function copyPath(path: string, write: (text: string) => Promise<void>): Promise<void> {
    if (activeAction.value) return
    activeAction.value = 'copy-path'
    feedback.value = null
    try {
      await write(path)
      feedback.value = { tone: 'success', message: '프로젝트 경로를 복사했습니다.' }
    } catch {
      feedback.value = { tone: 'error', message: '프로젝트 경로를 복사할 수 없습니다.' }
    } finally {
      activeAction.value = null
    }
  }

  function reset(): void {
    activeAction.value = null
    feedback.value = null
  }

  return { activeAction, feedback, run, copyPath, reset }
}

function successMessage(action: ProjectOpenAction): string {
  return {
    vscode: 'VS Code 열기를 요청했습니다.',
    folder: '프로젝트 폴더 열기를 요청했습니다.',
    terminal: '터미널 열기를 요청했습니다.',
    'runtime-url': '실행 중인 앱 열기를 요청했습니다.',
    github: 'GitHub 저장소 열기를 요청했습니다.',
  }[action]
}

function failureMessage(action: ProjectOpenAction): string {
  return {
    vscode: 'VS Code를 열 수 없습니다.',
    folder: '프로젝트 폴더를 열 수 없습니다.',
    terminal: '터미널을 열 수 없습니다.',
    'runtime-url': '실행 중인 앱 주소를 확인할 수 없습니다.',
    github: 'GitHub 저장소를 열 수 없습니다.',
  }[action]
}
