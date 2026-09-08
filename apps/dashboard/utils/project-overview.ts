import type { GitHubAvailability, GitHubSummary, ProjectOverview } from '@dev-radar/shared'

export type ProjectFilter = 'all' | 'running' | 'changes' | 'attention' | 'review' | 'ci-failing'
export type ProjectSort = 'attention' | 'name' | 'recent'

export interface OverviewMetrics {
  total: number
  running: number
  changes: number
  attention: number
  listeningPorts: number
}

export interface ProjectOverviewQuery {
  search?: string
  filter?: ProjectFilter
  sort?: ProjectSort
  github?: ReadonlyMap<string, GitHubSummary>
}

export interface GitHubMetrics {
  repositories: number
  openPullRequests: number
  reviewRequests: number
  failingCi: number
}

export function summarizeProjects(projects: ProjectOverview[]): OverviewMetrics {
  return projects.reduce<OverviewMetrics>((summary, project) => {
    summary.total += 1
    summary.running += project.runtime.status === 'running' ? 1 : 0
    summary.changes += hasWorkingTreeChanges(project) ? 1 : 0
    summary.attention += needsAttention(project) ? 1 : 0
    summary.listeningPorts += project.runtime.ports.length
    return summary
  }, { total: 0, running: 0, changes: 0, attention: 0, listeningPorts: 0 })
}

export function summarizeGitHub(summaries: readonly GitHubSummary[]): GitHubMetrics {
  return summaries.reduce<GitHubMetrics>((metrics, summary) => {
    if (summary.status === 'available') metrics.repositories += 1
    metrics.openPullRequests += summary.pullRequests?.openCount ?? 0
    metrics.reviewRequests += summary.pullRequests?.reviewRequestedCount ?? 0
    metrics.failingCi += summary.ci?.status === 'failing' ? 1 : 0
    return metrics
  }, { repositories: 0, openPullRequests: 0, reviewRequests: 0, failingCi: 0 })
}

export function githubUnavailableMessage(status: GitHubAvailability): string {
  if (status === 'available') return ''
  if (status === 'unauthenticated') return 'Authentication required. Sign in with GitHub CLI to load remote status.'
  if (status === 'unsupported') return 'No GitHub origin detected.'
  if (status === 'timeout') return 'GitHub lookup timed out. Local status is unaffected.'
  return 'GitHub metadata is unavailable. Local status is unaffected.'
}

export function selectProjects(
  projects: ProjectOverview[],
  query: ProjectOverviewQuery = {},
): ProjectOverview[] {
  const search = query.search?.trim().toLocaleLowerCase() ?? ''
  const filter = query.filter ?? 'all'
  const sort = query.sort ?? 'attention'

  return projects
    .filter((project) => matchesSearch(project, search, query.github?.get(project.id))
      && matchesFilter(project, filter, query.github?.get(project.id)))
    .sort((left, right) => compareProjects(
      left,
      right,
      sort,
      query.github?.get(left.id),
      query.github?.get(right.id),
    ))
}

export function needsAttention(project: ProjectOverview, github?: GitHubSummary): boolean {
  return !project.git.available
    || project.runtime.status === 'unknown'
    || (project.git.workingTree?.conflicted ?? 0) > 0
    || (project.git.upstream?.behind ?? 0) > 0
    || (github?.pullRequests?.reviewRequestedCount ?? 0) > 0
    || github?.ci?.status === 'failing'
}

export function hasWorkingTreeChanges(project: ProjectOverview): boolean {
  return project.git.workingTree ? !project.git.workingTree.clean : false
}

function matchesSearch(project: ProjectOverview, search: string, github?: GitHubSummary): boolean {
  if (!search) return true

  return [
    project.name,
    project.path,
    project.git.branch,
    project.git.originUrl,
    github?.repository ? `${github.repository.owner}/${github.repository.name}` : null,
  ]
    .filter((value): value is string => Boolean(value))
    .some((value) => value.toLocaleLowerCase().includes(search))
}

function matchesFilter(project: ProjectOverview, filter: ProjectFilter, github?: GitHubSummary): boolean {
  if (filter === 'running') return project.runtime.status === 'running'
  if (filter === 'changes') return hasWorkingTreeChanges(project)
  if (filter === 'attention') return needsAttention(project, github)
  if (filter === 'review') return (github?.pullRequests?.reviewRequestedCount ?? 0) > 0
  if (filter === 'ci-failing') return github?.ci?.status === 'failing'
  return true
}

function compareProjects(
  left: ProjectOverview,
  right: ProjectOverview,
  sort: ProjectSort,
  leftGithub?: GitHubSummary,
  rightGithub?: GitHubSummary,
): number {
  if (sort === 'name') return compareNames(left, right)

  if (sort === 'recent') {
    const timestampDifference = commitTimestamp(right) - commitTimestamp(left)
    return timestampDifference || compareNames(left, right)
  }

  return attentionScore(right, rightGithub) - attentionScore(left, leftGithub) || compareNames(left, right)
}

function attentionScore(project: ProjectOverview, github?: GitHubSummary): number {
  let score = 0
  if (!project.git.available || project.runtime.status === 'unknown') score += 100
  score += (project.git.workingTree?.conflicted ?? 0) * 20
  score += (project.git.upstream?.behind ?? 0) * 5
  if (hasWorkingTreeChanges(project)) score += 2
  if (project.runtime.status === 'running') score += 1
  score += (github?.pullRequests?.reviewRequestedCount ?? 0) * 30
  if (github?.ci?.status === 'failing') score += 40
  return score
}

function commitTimestamp(project: ProjectOverview): number {
  const timestamp = project.git.head?.committedAt
    ? new Date(project.git.head.committedAt).getTime()
    : 0
  return Number.isFinite(timestamp) ? timestamp : 0
}

function compareNames(left: ProjectOverview, right: ProjectOverview): number {
  return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
}
