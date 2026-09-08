import type { ProjectOverview } from '@dev-radar/shared'

export type ProjectFilter = 'all' | 'running' | 'changes' | 'attention'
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

export function selectProjects(
  projects: ProjectOverview[],
  query: ProjectOverviewQuery = {},
): ProjectOverview[] {
  const search = query.search?.trim().toLocaleLowerCase() ?? ''
  const filter = query.filter ?? 'all'
  const sort = query.sort ?? 'attention'

  return projects
    .filter((project) => matchesSearch(project, search) && matchesFilter(project, filter))
    .sort((left, right) => compareProjects(left, right, sort))
}

export function needsAttention(project: ProjectOverview): boolean {
  return !project.git.available
    || project.runtime.status === 'unknown'
    || (project.git.workingTree?.conflicted ?? 0) > 0
    || (project.git.upstream?.behind ?? 0) > 0
}

export function hasWorkingTreeChanges(project: ProjectOverview): boolean {
  return project.git.workingTree ? !project.git.workingTree.clean : false
}

function matchesSearch(project: ProjectOverview, search: string): boolean {
  if (!search) return true

  return [project.name, project.path, project.git.branch, project.git.originUrl]
    .filter((value): value is string => Boolean(value))
    .some((value) => value.toLocaleLowerCase().includes(search))
}

function matchesFilter(project: ProjectOverview, filter: ProjectFilter): boolean {
  if (filter === 'running') return project.runtime.status === 'running'
  if (filter === 'changes') return hasWorkingTreeChanges(project)
  if (filter === 'attention') return needsAttention(project)
  return true
}

function compareProjects(left: ProjectOverview, right: ProjectOverview, sort: ProjectSort): number {
  if (sort === 'name') return compareNames(left, right)

  if (sort === 'recent') {
    const timestampDifference = commitTimestamp(right) - commitTimestamp(left)
    return timestampDifference || compareNames(left, right)
  }

  return attentionScore(right) - attentionScore(left) || compareNames(left, right)
}

function attentionScore(project: ProjectOverview): number {
  let score = 0
  if (!project.git.available || project.runtime.status === 'unknown') score += 100
  score += (project.git.workingTree?.conflicted ?? 0) * 20
  score += (project.git.upstream?.behind ?? 0) * 5
  if (hasWorkingTreeChanges(project)) score += 2
  if (project.runtime.status === 'running') score += 1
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
