import type {
  GitHeadSummary,
  GitHubSummary,
  ProjectHealthSummary,
  ProjectOverview,
  SeenStateSnapshot,
} from '@dev-radar/shared'

export type ProjectPulseKind = 'changes' | 'git-sync' | 'runtime' | 'health' | 'seen'
export type ProjectPulseTone = 'neutral' | 'positive' | 'attention' | 'unknown'

export interface ProjectPulseItem {
  kind: ProjectPulseKind
  label: string
  value: string
  tone: ProjectPulseTone
}

export type ProjectActivityCategory = 'git_commit' | 'github_ci' | 'github_review' | 'seen'

export interface ProjectActivityItem {
  id: string
  category: ProjectActivityCategory
  occurredAt: string
  title: string
  detail: string | null
  commitSha: string | null
}

export interface ProjectActivityInput {
  commits?: GitHeadSummary[]
  github?: GitHubSummary | null
  seen?: SeenStateSnapshot | null
  limit?: number
}

export function buildProjectPulse(
  project: ProjectOverview,
  health: ProjectHealthSummary | null | undefined,
  seen: SeenStateSnapshot | null | undefined,
): ProjectPulseItem[] {
  return [
    changesPulse(project),
    syncPulse(project),
    {
      kind: 'runtime',
      label: 'Runtime',
      value: runtimeLabel(project.runtime.status),
      tone: project.runtime.status === 'unknown' ? 'unknown' : project.runtime.status === 'running' ? 'positive' : 'neutral',
    },
    {
      kind: 'health',
      label: 'Health',
      value: healthLabel(health?.status),
      tone: health?.status === 'healthy' ? 'positive' : health?.status === 'attention' ? 'attention' : 'unknown',
    },
    {
      kind: 'seen',
      label: '마지막 확인',
      value: seen ? seen.seenAt : '첫 확인 전',
      tone: seen ? 'neutral' : 'unknown',
    },
  ]
}

export function buildProjectActivity(input: ProjectActivityInput): ProjectActivityItem[] {
  const items: ProjectActivityItem[] = []

  for (const commit of input.commits ?? []) {
    addIfTimestamped(items, commit.committedAt, {
      id: `commit:${commit.sha}`,
      category: 'git_commit',
      title: commit.subject,
      detail: commit.shortSha,
      commitSha: commit.sha,
    })
  }

  const github = input.github?.status === 'available' ? input.github : null
  if (github?.ci && github.ci.status !== 'none' && github.ci.updatedAt) {
    addIfTimestamped(items, github.ci.updatedAt, {
      id: `ci:${github.ci.updatedAt}:${github.ci.status}`,
      category: 'github_ci',
      title: ciTitle(github.ci.status),
      detail: github.ci.workflowName,
      commitSha: null,
    })
  }

  for (const pullRequest of github?.pullRequests?.items ?? []) {
    if (!pullRequest.reviewRequested) continue
    addIfTimestamped(items, pullRequest.updatedAt, {
      id: `review:${pullRequest.number}:${pullRequest.updatedAt}`,
      category: 'github_review',
      title: `#${pullRequest.number} 검토 요청 PR 업데이트`,
      detail: pullRequest.title,
      commitSha: null,
    })
  }

  if (input.seen) {
    addIfTimestamped(items, input.seen.seenAt, {
      id: `seen:${input.seen.seenAt}`,
      category: 'seen',
      title: '프로젝트 마지막 확인',
      detail: null,
      commitSha: null,
    })
  }

  const limit = Math.max(0, input.limit ?? 10)
  return items
    .sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt) || left.id.localeCompare(right.id))
    .slice(0, limit)
}

function changesPulse(project: ProjectOverview): ProjectPulseItem {
  const tree = project.git.workingTree
  if (!project.git.available || !tree) return { kind: 'changes', label: '변경 사항', value: '확인 불가', tone: 'unknown' }
  if (tree.clean) return { kind: 'changes', label: '변경 사항', value: '변경 없음', tone: 'positive' }
  const count = tree.files?.length ?? tree.staged + tree.modified + tree.untracked + tree.conflicted
  return { kind: 'changes', label: '변경 사항', value: `파일 ${count}개`, tone: 'attention' }
}

function syncPulse(project: ProjectOverview): ProjectPulseItem {
  if (!project.git.available) return { kind: 'git-sync', label: 'Local tracking', value: '확인 불가', tone: 'unknown' }
  const upstream = project.git.upstream
  if (!upstream) return { kind: 'git-sync', label: 'Local tracking', value: 'upstream 없음', tone: 'unknown' }
  const tone = upstream.behind > 0 ? 'attention' : upstream.ahead > 0 ? 'neutral' : 'positive'
  return { kind: 'git-sync', label: 'Local tracking', value: `ahead ${upstream.ahead} · behind ${upstream.behind}`, tone }
}

function addIfTimestamped(
  items: ProjectActivityItem[],
  occurredAt: string,
  item: Omit<ProjectActivityItem, 'occurredAt'>,
): void {
  if (!Number.isFinite(Date.parse(occurredAt))) return
  items.push({ ...item, occurredAt })
}

function runtimeLabel(status: ProjectOverview['runtime']['status']): string {
  return status === 'running' ? '실행 중' : status === 'stopped' ? '중지됨' : '확인 불가'
}

function healthLabel(status: ProjectHealthSummary['status'] | undefined): string {
  return status === 'healthy' ? '정상' : status === 'attention' ? '확인 필요' : '확인 불가'
}

function ciTitle(status: NonNullable<GitHubSummary['ci']>['status']): string {
  return status === 'passing' ? 'GitHub CI 통과'
    : status === 'failing' ? 'GitHub CI 실패'
      : status === 'running' ? 'GitHub CI 실행 중'
        : 'GitHub CI 상태 확인 불가'
}
