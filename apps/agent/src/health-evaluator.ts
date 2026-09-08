import type {
  GitHubSummary,
  HealthSeverity,
  ProjectHealthIssue,
  ProjectHealthSourceCoverage,
  ProjectHealthSummary,
  ProjectOverview,
} from '@dev-radar/shared'

export const GITHUB_HEALTH_STALE_AFTER_MS = 120_000

const severityRank: Record<HealthSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
}

export interface HealthEvaluationOptions {
  evaluatedAt?: Date
  githubStaleAfterMs?: number
}

export function evaluateProjectHealth(
  project: ProjectOverview,
  github: GitHubSummary,
  options: HealthEvaluationOptions = {},
): ProjectHealthSummary {
  const evaluatedAt = options.evaluatedAt ?? new Date()
  const staleAfterMs = options.githubStaleAfterMs ?? GITHUB_HEALTH_STALE_AFTER_MS
  const issues = collectIssues(project, github).sort(compareIssues)
  const coverage = collectCoverage(project, github, evaluatedAt, staleAfterMs)
  const incompleteRemoteCoverage = coverage.some(
    ({ source, status }) => source === 'github' && ['unavailable', 'stale', 'partial'].includes(status),
  )
  const status = issues.length ? 'attention' : incompleteRemoteCoverage ? 'unknown' : 'healthy'

  return {
    repositoryId: project.id,
    projectName: project.name,
    status,
    issues,
    primaryReason: issues[0]?.reason
      ?? (incompleteRemoteCoverage
        ? coverage.find(({ source }) => source === 'github')?.reason ?? 'GitHub health coverage is incomplete.'
        : 'No actionable issues detected.'),
    coverage,
    evaluatedAt: evaluatedAt.toISOString(),
  }
}

export function compareIssues(left: ProjectHealthIssue, right: ProjectHealthIssue): number {
  return severityRank[right.severity] - severityRank[left.severity]
    || right.priority - left.priority
    || left.code.localeCompare(right.code)
}

function collectIssues(project: ProjectOverview, github: GitHubSummary): ProjectHealthIssue[] {
  const issues: ProjectHealthIssue[] = []
  const tree = project.git.workingTree
  const conflicted = tree?.conflicted ?? 0

  if (conflicted > 0) {
    issues.push(issue('git_conflict', 'critical', 1000, 'local-git', 'Resolve merge conflicts',
      `${conflicted} conflicted ${conflicted === 1 ? 'file blocks' : 'files block'} safe Git work.`))
  }
  if (github.ci?.status === 'failing') {
    issues.push(issue('github_ci_failing', 'high', 900, 'github', 'Fix failing CI',
      'The latest default-branch GitHub Actions run is failing.'))
  }
  const reviewCount = github.pullRequests?.reviewRequestedCount ?? 0
  if (reviewCount > 0) {
    issues.push(issue('github_review_requested', 'high', 800, 'github', 'Review requested',
      `${reviewCount} open pull ${reviewCount === 1 ? 'request needs' : 'requests need'} your review.`))
  }
  const behind = project.git.upstream?.behind ?? 0
  if (behind > 0) {
    issues.push(issue('local_tracking_behind', 'medium', 600, 'local-git', 'Local tracking reports behind',
      `The local branch is ${behind} ${behind === 1 ? 'commit' : 'commits'} behind ${project.git.upstream?.name} based on local tracking refs.`))
  }
  if (!project.git.available || !tree) {
    issues.push(issue('local_git_unavailable', 'medium', 550, 'local-git', 'Local Git unavailable',
      'DevRadar could not inspect this repository\'s local Git state.'))
  }
  if (project.runtime.status === 'unknown') {
    issues.push(issue('runtime_unknown', 'medium', 500, 'runtime', 'Runtime status unknown',
      'DevRadar could not determine whether this project has a matching local process.'))
  }
  if (tree && !tree.clean && conflicted === 0 && issues.some(({ severity }) => severity !== 'low')) {
    const changeCount = tree.staged + tree.modified + tree.untracked
    issues.push(issue('working_tree_dirty', 'low', 100, 'local-git', 'Review local changes',
      `${changeCount} working tree ${changeCount === 1 ? 'change is' : 'changes are'} not committed.`))
  }
  return issues
}

function collectCoverage(
  project: ProjectOverview,
  github: GitHubSummary,
  evaluatedAt: Date,
  staleAfterMs: number,
): ProjectHealthSourceCoverage[] {
  const gitAvailable = project.git.available && project.git.workingTree !== null
  const runtimeAvailable = project.runtime.status !== 'unknown'
  const githubCoverage = githubCoverageFor(github, evaluatedAt, staleAfterMs)
  return [
    {
      source: 'local-git',
      status: gitAvailable ? 'available' : 'unavailable',
      observedAt: null,
      reason: gitAvailable ? null : 'Local Git inspection is unavailable.',
    },
    {
      source: 'runtime',
      status: runtimeAvailable ? 'available' : 'unavailable',
      observedAt: null,
      reason: runtimeAvailable ? null : 'Runtime inspection is unavailable.',
    },
    githubCoverage,
  ]
}

function githubCoverageFor(
  github: GitHubSummary,
  evaluatedAt: Date,
  staleAfterMs: number,
): ProjectHealthSourceCoverage {
  if (github.status === 'unsupported') {
    return { source: 'github', status: 'unsupported', observedAt: null, reason: 'No GitHub repository is configured.' }
  }
  if (github.status !== 'available') {
    return {
      source: 'github',
      status: 'unavailable',
      observedAt: github.fetchedAt,
      reason: github.status === 'unauthenticated'
        ? 'GitHub authentication is required to evaluate CI and review requests.'
        : 'GitHub health signals are unavailable; local checks remain valid.',
    }
  }
  if (!github.fetchedAt || !github.pullRequests || !github.ci || github.ci.status === 'unknown') {
    return {
      source: 'github',
      status: 'partial',
      observedAt: github.fetchedAt,
      reason: 'GitHub CI or review coverage is incomplete; local checks remain valid.',
    }
  }
  const fetchedAt = new Date(github.fetchedAt).getTime()
  if (!Number.isFinite(fetchedAt) || evaluatedAt.getTime() - fetchedAt > staleAfterMs) {
    return {
      source: 'github',
      status: 'stale',
      observedAt: github.fetchedAt,
      reason: 'GitHub health signals are stale; refresh remote metadata before relying on a healthy result.',
    }
  }
  return { source: 'github', status: 'available', observedAt: github.fetchedAt, reason: null }
}

function issue(
  code: ProjectHealthIssue['code'],
  severity: ProjectHealthIssue['severity'],
  priority: number,
  source: ProjectHealthIssue['source'],
  title: string,
  reason: string,
): ProjectHealthIssue {
  return { code, severity, priority, source, title, reason }
}
