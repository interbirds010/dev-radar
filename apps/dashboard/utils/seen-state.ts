import type {
  GitHubAvailability,
  GitHubCiSummary,
  GitHubSummary,
  ProjectHealthStatus,
  ProjectHealthSummary,
  ProjectOverview,
  RuntimeSummary,
  SeenStateInput,
  SeenStateSnapshot,
} from '@dev-radar/shared'

export type SeenStateChangeKind = 'head' | 'branch' | 'working-tree' | 'file-count' | 'runtime' | 'health' | 'github' | 'ci' | 'review' | 'ahead' | 'behind'
export interface SeenStateChange { kind: SeenStateChangeKind, label: string }
export interface SeenStateSession { baseline: SeenStateSnapshot | null, current: SeenStateInput, changes: SeenStateChange[] }

export function buildSeenStateInput(
  project: ProjectOverview,
  health: ProjectHealthSummary | undefined,
  github: GitHubSummary | undefined,
): SeenStateInput {
  const gitAvailable = project.git.available
  return {
    headSha: gitAvailable ? project.git.head?.sha ?? null : null,
    branch: gitAvailable ? project.git.branch : null,
    workingTreeClean: gitAvailable ? project.git.workingTree?.clean ?? null : null,
    changedFileCount: gitAvailable && project.git.workingTree
      ? project.git.workingTree.files?.length ?? project.git.workingTree.staged + project.git.workingTree.modified + project.git.workingTree.untracked + project.git.workingTree.conflicted
      : null,
    runtimeStatus: project.runtime.status,
    healthStatus: health?.status ?? null,
    githubStatus: github?.status ?? null,
    ciStatus: github?.ci?.status ?? null,
    reviewRequestedCount: github?.pullRequests?.reviewRequestedCount ?? null,
    ahead: gitAvailable ? project.git.upstream?.ahead ?? null : null,
    behind: gitAvailable ? project.git.upstream?.behind ?? null : null,
  }
}

export function createSeenStateSession(baseline: SeenStateSnapshot | null, current: SeenStateInput): SeenStateSession {
  const frozenBaseline = baseline ? { ...baseline } : null
  const frozenCurrent = { ...current }
  return { baseline: frozenBaseline, current: frozenCurrent, changes: compareSeenState(frozenBaseline, frozenCurrent) }
}

export function compareSeenState(baseline: SeenStateSnapshot | null, current: SeenStateInput): SeenStateChange[] {
  if (!baseline) return []
  const changes: SeenStateChange[] = []
  compare(changes, 'head', baseline.headSha, current.headSha, () => 'HEAD 변경됨')
  compare(changes, 'branch', baseline.branch, current.branch, (from, to) => `branch ${from} → ${to}`)
  compare(changes, 'working-tree', baseline.workingTreeClean, current.workingTreeClean,
    (from, to) => `${from ? 'clean' : 'dirty'} → ${to ? 'clean' : 'dirty'}`)
  compare(changes, 'file-count', baseline.changedFileCount, current.changedFileCount,
    (from, to) => `변경 파일 ${from} → ${to}`)
  compare(changes, 'runtime', baseline.runtimeStatus, current.runtimeStatus,
    (from, to) => `Runtime ${runtimeLabel(from)} → ${runtimeLabel(to)}`)
  compare(changes, 'health', baseline.healthStatus, current.healthStatus,
    (from, to) => `Health ${healthLabel(from)} → ${healthLabel(to)}`)
  compare(changes, 'github', baseline.githubStatus, current.githubStatus,
    (from, to) => `GitHub ${githubLabel(from)} → ${githubLabel(to)}`)
  compare(changes, 'ci', baseline.ciStatus, current.ciStatus,
    (from, to) => `CI ${ciLabel(from)} → ${ciLabel(to)}`)
  compare(changes, 'review', baseline.reviewRequestedCount, current.reviewRequestedCount,
    (from, to) => `Review 요청 ${from} → ${to}`)
  compare(changes, 'ahead', baseline.ahead, current.ahead, (from, to) => `ahead ${from} → ${to}`)
  compare(changes, 'behind', baseline.behind, current.behind, (from, to) => `behind ${from} → ${to}`)
  return changes
}

function compare<T>(changes: SeenStateChange[], kind: SeenStateChangeKind, from: T | null, to: T | null, label: (from: T, to: T) => string): void {
  if (from === null || to === null || from === to) return
  changes.push({ kind, label: label(from, to) })
}

function runtimeLabel(status: RuntimeSummary['status']): string { return { running: '실행 중', stopped: '중지됨', unknown: '확인 불가' }[status] }
function healthLabel(status: ProjectHealthStatus): string { return { healthy: '정상', attention: '확인 필요', unknown: '확인 불가' }[status] }
function githubLabel(status: GitHubAvailability): string { return { available: '연결됨', unavailable: '확인 불가', unauthenticated: '인증 필요', unsupported: '미지원', timeout: '시간 초과' }[status] }
function ciLabel(status: GitHubCiSummary['status']): string { return { passing: '통과', failing: '실패', running: '실행 중', unknown: '확인 불가', none: '없음' }[status] }
