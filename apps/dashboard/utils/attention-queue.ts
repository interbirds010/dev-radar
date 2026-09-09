import type { GitHubSummary, ProjectCategory, ProjectHealthSummary, ProjectOverview, WorkContext } from '@dev-radar/shared'
import type { SeenStateChange } from './seen-state'

export type AttentionReasonSource = 'automatic' | 'seen' | 'user'
export type AttentionQueueTier = 'automatic' | 'seen' | 'blocker'

export interface AttentionQueueReason {
  key: string
  label: string
  source: AttentionReasonSource
}

export interface AttentionQueueItem {
  projectId: string
  projectName: string
  category: ProjectCategory | null
  stack: string[]
  runtimeStatus: ProjectOverview['runtime']['status']
  tier: AttentionQueueTier
  primaryReason: AttentionQueueReason
  additionalReasons: AttentionQueueReason[]
  seenChangeCount: number
}

const automaticOrder = [
  'git-conflict',
  'ci-failing',
  'review-requested',
  'tracking-behind',
  'git-unavailable',
  'runtime-unknown',
  'health-attention',
] as const

const issueKeys = new Map([
  ['git_conflict', 'git-conflict'],
  ['github_ci_failing', 'ci-failing'],
  ['github_review_requested', 'review-requested'],
  ['local_tracking_behind', 'tracking-behind'],
  ['local_git_unavailable', 'git-unavailable'],
  ['runtime_unknown', 'runtime-unknown'],
])

export function buildAttentionQueue(
  projects: readonly ProjectOverview[],
  healthByProjectId: ReadonlyMap<string, ProjectHealthSummary>,
  githubByProjectId: ReadonlyMap<string, GitHubSummary>,
  workContextByProjectId: ReadonlyMap<string, WorkContext>,
  seenChangesByProjectId: ReadonlyMap<string, readonly SeenStateChange[]>,
): AttentionQueueItem[] {
  const inputOrder = new Map(projects.map((project, index) => [project.id, index]))

  return projects.flatMap((project): AttentionQueueItem[] => {
    const health = healthByProjectId.get(project.id)
    const github = githubByProjectId.get(project.id)
    const context = workContextByProjectId.get(project.id)
    const seenChanges = seenChangesByProjectId.get(project.id) ?? []
    const reasons = automaticReasons(project, health, github)

    if (seenChanges.length) {
      reasons.push({ key: 'seen-changes', label: `마지막 확인 이후 새 변화 ${seenChanges.length}건`, source: 'seen' })
    }

    const blocker = context?.blocker?.trim()
    if (blocker) reasons.push({ key: 'user-blocker', label: blocker, source: 'user' })
    if (!reasons.length) return []

    const tier: AttentionQueueTier = reasons.some(reason => reason.source === 'automatic')
      ? 'automatic'
      : reasons.some(reason => reason.source === 'seen') ? 'seen' : 'blocker'

    return [{
      projectId: project.id,
      projectName: project.name,
      category: project.identity?.category ?? null,
      stack: project.identity?.stack ?? [],
      runtimeStatus: project.runtime.status,
      tier,
      primaryReason: reasons[0]!,
      additionalReasons: selectAdditionalReasons(reasons),
      seenChangeCount: seenChanges.length,
    }]
  }).sort((left, right) => {
    const tierOrder: AttentionQueueTier[] = ['automatic', 'seen', 'blocker']
    const tierDifference = tierOrder.indexOf(left.tier) - tierOrder.indexOf(right.tier)
    if (tierDifference) return tierDifference
    if (left.tier === 'automatic' && right.tier === 'automatic') {
      const reasonDifference = automaticOrder.indexOf(left.primaryReason.key as typeof automaticOrder[number])
        - automaticOrder.indexOf(right.primaryReason.key as typeof automaticOrder[number])
      if (reasonDifference) return reasonDifference
    }
    return (inputOrder.get(left.projectId) ?? 0) - (inputOrder.get(right.projectId) ?? 0)
  })
}

function selectAdditionalReasons(reasons: AttentionQueueReason[]): AttentionQueueReason[] {
  const candidates = reasons.slice(1)
  if (candidates.length <= 2) return candidates

  const selected = [candidates[0]!]
  const userReason = candidates.find(reason => reason.source === 'user')
  const seenReason = candidates.find(reason => reason.source === 'seen')
  const distinctSourceReason = userReason ?? seenReason
  if (distinctSourceReason && distinctSourceReason !== selected[0]) selected.push(distinctSourceReason)
  else selected.push(candidates[1]!)
  return selected
}

function automaticReasons(
  project: ProjectOverview,
  health: ProjectHealthSummary | undefined,
  github: GitHubSummary | undefined,
): AttentionQueueReason[] {
  const reasons = new Map<string, AttentionQueueReason>()
  const add = (key: string, label: string) => reasons.set(key, { key, label, source: 'automatic' })

  const conflicts = project.git.workingTree?.conflicted ?? 0
  if (conflicts > 0) add('git-conflict', `Git 충돌 ${conflicts}개`)
  if (github?.ci?.status === 'failing') add('ci-failing', 'GitHub CI 실패')
  const reviewRequests = github?.pullRequests?.reviewRequestedCount ?? 0
  if (reviewRequests > 0) add('review-requested', `Review 요청 ${reviewRequests}개`)
  const behind = project.git.upstream?.behind ?? 0
  if (behind > 0) add('tracking-behind', `로컬 branch가 ${behind} commit 뒤처짐`)
  if (!project.git.available) add('git-unavailable', '로컬 Git 확인 불가')
  if (project.runtime.status === 'unknown') add('runtime-unknown', 'Runtime 확인 불가')

  for (const issue of health?.issues ?? []) {
    const key = issueKeys.get(issue.code)
    if (!key || reasons.has(key)) continue
    if (key === 'git-conflict') add(key, 'Git 충돌 확인 필요')
    if (key === 'ci-failing') add(key, 'GitHub CI 실패')
    if (key === 'review-requested') add(key, 'Review 요청 확인 필요')
    if (key === 'tracking-behind') add(key, '로컬 branch 뒤처짐')
    if (key === 'git-unavailable') add(key, '로컬 Git 확인 불가')
    if (key === 'runtime-unknown') add(key, 'Runtime 확인 불가')
  }

  const meaningfulHealthIssues = health?.issues.some(issue => issue.code !== 'working_tree_dirty') ?? false
  if (health?.status === 'attention' && !meaningfulHealthIssues && health.issues.length === 0) {
    add('health-attention', health.primaryReason.trim() || '프로젝트 Health 확인 필요')
  }

  return automaticOrder.flatMap(key => reasons.get(key) ?? [])
}
