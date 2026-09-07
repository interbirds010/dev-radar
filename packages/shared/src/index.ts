export interface AgentHealth {
  ok: true
  service: 'dev-radar-agent'
  version: string
}

export interface ProjectSummary {
  id: string
  name: string
  path: string
}

export interface GitHeadSummary {
  sha: string
  shortSha: string
  subject: string
  committedAt: string
}

export interface GitWorkingTreeSummary {
  clean: boolean
  staged: number
  modified: number
  untracked: number
  conflicted: number
}

export interface GitUpstreamSummary {
  name: string
  ahead: number
  behind: number
}

export interface GitStatusSummary {
  repositoryId: string
  available: boolean
  branch: string | null
  detached: boolean
  head: GitHeadSummary | null
  workingTree: GitWorkingTreeSummary | null
  originUrl: string | null
  upstream: GitUpstreamSummary | null
  error: 'timeout' | 'unavailable' | null
}

export interface ProjectOverview extends ProjectSummary {
  git: GitStatusSummary
}

export interface ProjectDiscoveryWarning {
  path: string
  code: string
}

export interface ProjectDiscoveryResponse {
  scanRoot: string
  projects: ProjectSummary[]
  warnings: ProjectDiscoveryWarning[]
  durationMs: number
  cached: boolean
}

export interface ProjectOverviewResponse extends Omit<ProjectDiscoveryResponse, 'projects'> {
  projects: ProjectOverview[]
  gitDurationMs: number
  gitCached: boolean
}
