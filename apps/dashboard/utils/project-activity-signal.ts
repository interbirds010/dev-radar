import type { ProjectOverview } from '@dev-radar/shared'

export type ActivityLevel = 'active' | 'recent' | 'current' | 'quiet' | 'unknown'
export type ActivityReasonKind = 'commit' | 'changes' | 'ahead' | 'runtime' | 'coverage'

export interface ActivityReason {
  kind: ActivityReasonKind
  label: string
}

export interface ProjectActivitySignal {
  projectId: string
  projectName: string
  level: ActivityLevel
  score: number
  reasons: ActivityReason[]
  lastActivityAt: string | null
}

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS
const RECENT_COMMIT_MS = 7 * DAY_MS

export function deriveActivitySignal(project: ProjectOverview, now: Date): ProjectActivitySignal {
  const reasons: ActivityReason[] = []
  const tree = project.git.workingTree
  const gitKnown = project.git.available && tree !== null
  let score = 0
  let lastActivityAt: string | null = null
  let hasRecentTimedEvidence = false
  let hasCurrentDevelopmentEvidence = false

  const committedAt = project.git.head?.committedAt
  const commitTime = committedAt ? Date.parse(committedAt) : Number.NaN
  const nowTime = now.getTime()
  if (Number.isFinite(commitTime) && commitTime <= nowTime) {
    const ageMs = nowTime - commitTime
    lastActivityAt = committedAt!
    if (ageMs <= HOUR_MS) {
      score += 3
      hasRecentTimedEvidence = true
    }
    else if (ageMs <= DAY_MS) {
      score += 2
      hasRecentTimedEvidence = true
    }
    else if (ageMs <= RECENT_COMMIT_MS) {
      score += 1
    }
    reasons.push({ kind: 'commit', label: commitReason(ageMs) })
  }

  if (tree && !tree.clean) {
    const count = tree.files?.length ?? tree.staged + tree.modified + tree.untracked + tree.conflicted
    score += 3
    hasCurrentDevelopmentEvidence = true
    reasons.push({ kind: 'changes', label: `현재 변경 파일 ${count}개` })
  }

  const ahead = project.git.upstream?.ahead ?? 0
  if (ahead > 0) {
    score += 2
    hasCurrentDevelopmentEvidence = true
    reasons.push({ kind: 'ahead', label: `local ahead ${ahead}` })
  }

  if (project.runtime.status === 'running') {
    score += 1
    reasons.push({ kind: 'runtime', label: project.runtime.ports.length ? `runtime 실행 중 · port ${project.runtime.ports.length}개` : 'runtime 실행 중' })
  }

  if (!gitKnown) {
    return {
      projectId: project.id,
      projectName: project.name,
      level: 'unknown',
      score: 0,
      reasons: [{ kind: 'coverage', label: 'Git 활동 확인 불가' }],
      lastActivityAt: null,
    }
  }

  return {
    projectId: project.id,
    projectName: project.name,
    level: hasRecentTimedEvidence
      ? score >= 4 ? 'active' : 'recent'
      : hasCurrentDevelopmentEvidence ? 'current' : 'quiet',
    score,
    reasons: reasons.slice(0, 3).length ? reasons.slice(0, 3) : [{ kind: 'coverage', label: '최근 감지된 활동 없음' }],
    lastActivityAt,
  }
}

export function selectRecentDevelopmentActivity(
  projects: readonly ProjectOverview[],
  now: Date,
  limit = 5,
): ProjectActivitySignal[] {
  const levelRank: Record<ActivityLevel, number> = { active: 4, recent: 3, current: 2, quiet: 1, unknown: 0 }
  return projects
    .map(project => deriveActivitySignal(project, now))
    .filter(signal => signal.level !== 'unknown')
    .sort((left, right) => levelRank[right.level] - levelRank[left.level]
      || right.score - left.score
      || timestamp(right.lastActivityAt) - timestamp(left.lastActivityAt)
      || left.projectName.localeCompare(right.projectName, undefined, { sensitivity: 'base' }))
    .slice(0, Math.max(0, limit))
}

function commitReason(ageMs: number): string {
  if (ageMs < 60_000) return '방금 commit'
  if (ageMs < HOUR_MS) return `${Math.floor(ageMs / 60_000)}분 전 commit`
  if (ageMs < DAY_MS) return `${Math.floor(ageMs / HOUR_MS)}시간 전 commit`
  return `마지막 commit ${Math.floor(ageMs / DAY_MS)}일 전`
}

function timestamp(value: string | null): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}
