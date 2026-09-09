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

export type ProjectCategory = 'frontend' | 'fullstack' | 'backend' | 'agent' | 'tool' | 'automation'

export interface ProjectIdentitySummary {
  category: ProjectCategory | null
  stack: string[]
}

export interface GitHeadSummary {
  sha: string
  shortSha: string
  subject: string
  committedAt: string
}

export interface GitRecentCommitsResponse {
  repositoryId: string
  status: 'available' | 'unavailable' | 'timeout'
  commits: GitHeadSummary[]
}

export interface GitWorkingTreeSummary {
  clean: boolean
  staged: number
  modified: number
  untracked: number
  conflicted: number
  files?: GitChangedFileSummary[]
}

export type GitFileStatus = 'modified' | 'added' | 'untracked' | 'staged' | 'deleted' | 'conflicted'

export interface GitChangedFileSummary {
  path: string
  statuses: GitFileStatus[]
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

export interface RuntimeProcessSummary {
  pid: number
  parentPid: number | null
  executable: string | null
}

export interface RuntimePortSummary {
  port: number
  address: string
  pid: number
}

export interface RuntimeSummary {
  repositoryId: string
  status: 'running' | 'stopped' | 'unknown'
  processes: RuntimeProcessSummary[]
  ports: RuntimePortSummary[]
  primaryUrl: string | null
  error: 'timeout' | 'unavailable' | null
}

export interface ProjectOverview extends ProjectSummary {
  identity?: ProjectIdentitySummary
  git: GitStatusSummary
  runtime: RuntimeSummary
}

export type ProjectOpenAction = 'vscode' | 'folder' | 'terminal' | 'runtime-url' | 'github'

export interface ProjectOpenActionResponse {
  ok: true
  action: ProjectOpenAction
}

export type GitRevertBlocker =
  | 'dirty_working_tree'
  | 'git_conflict'
  | 'detached_head'
  | 'operation_in_progress'

export interface GitRevertPreview {
  projectId: string
  projectName: string
  branch: string
  currentHeadSha: string
  currentHeadShortSha: string
  targetCommitSha: string
  targetCommitShortSha: string
  targetCommitSubject: string
  targetCommitCommittedAt: string
  workingTreeClean: boolean
  conflicted: number
  upstream: GitUpstreamSummary | null
  canRevert: boolean
  blocker: GitRevertBlocker | null
}

export interface GitRevertSuccess {
  ok: true
  revertedCommitSha: string
  newHeadSha: string
  newHeadShortSha: string
  newCommitSubject: string
}

export type GitPushBlocker =
  | 'git_unavailable'
  | 'detached_head'
  | 'dirty_working_tree'
  | 'git_conflict'
  | 'operation_in_progress'
  | 'upstream_missing'
  | 'remote_unavailable'
  | 'remote_branch_missing'
  | 'nothing_to_push'
  | 'local_behind'
  | 'push_not_fast_forward'

export interface GitPushPreview {
  projectId: string
  projectName: string
  branch: string
  currentHeadSha: string
  currentHeadShortSha: string
  upstream: string
  remoteHeadSha: string
  remoteHeadShortSha: string
  ahead: number
  behind: number
  commitsToPush: GitHeadSummary[]
  canPush: boolean
  blocker: GitPushBlocker | null
}

export interface GitPushSuccess {
  ok: true
  projectId: string
  branch: string
  upstream: string
  localHeadSha: string
  localHeadShortSha: string
  remoteHeadSha: string
  remoteHeadShortSha: string
}

export type GitHubAvailability =
  | 'available'
  | 'unavailable'
  | 'unauthenticated'
  | 'unsupported'
  | 'timeout'

export interface GitHubRepositorySummary {
  owner: string
  name: string
  url: string
  defaultBranch: string
}

export interface GitHubRemoteSummary {
  defaultBranchSha: string
  updatedAt: string
}

export interface GitHubPullRequestSummary {
  number: number
  title: string
  authorLogin: string | null
  headBranch: string
  baseBranch: string
  draft: boolean
  reviewRequested: boolean
  updatedAt: string
  url: string
}

export interface GitHubPullRequestsSummary {
  openCount: number
  reviewRequestedCount: number
  items: GitHubPullRequestSummary[]
}

export interface GitHubCiSummary {
  status: 'passing' | 'failing' | 'running' | 'unknown' | 'none'
  conclusion: string | null
  workflowName: string | null
  updatedAt: string | null
}

export interface GitHubSummary {
  repositoryId: string
  status: GitHubAvailability
  authenticated: boolean | null
  repository: GitHubRepositorySummary | null
  remote: GitHubRemoteSummary | null
  pullRequests: GitHubPullRequestsSummary | null
  ci: GitHubCiSummary | null
  fetchedAt: string | null
}

export interface GitHubOverviewResponse {
  projects: GitHubSummary[]
  durationMs: number
  cached: boolean
}

export type ProjectHealthStatus = 'healthy' | 'attention' | 'unknown'
export type HealthSeverity = 'critical' | 'high' | 'medium' | 'low'
export type HealthSource = 'local-git' | 'runtime' | 'github'
export type HealthCoverageStatus = 'available' | 'unavailable' | 'unsupported' | 'stale' | 'partial'

export type ProjectHealthIssueCode =
  | 'git_conflict'
  | 'github_ci_failing'
  | 'github_review_requested'
  | 'local_tracking_behind'
  | 'local_git_unavailable'
  | 'runtime_unknown'
  | 'working_tree_dirty'

export interface ProjectHealthIssue {
  code: ProjectHealthIssueCode
  severity: HealthSeverity
  priority: number
  source: HealthSource
  title: string
  reason: string
}

export interface ProjectHealthSourceCoverage {
  source: HealthSource
  status: HealthCoverageStatus
  observedAt: string | null
  reason: string | null
}

export interface ProjectHealthSummary {
  repositoryId: string
  projectName: string
  status: ProjectHealthStatus
  issues: ProjectHealthIssue[]
  primaryReason: string
  coverage: ProjectHealthSourceCoverage[]
  evaluatedAt: string
}

export interface ProjectHealthOverviewResponse {
  projects: ProjectHealthSummary[]
  evaluatedAt: string
  durationMs: number
}

export const SEEN_STATE_SCHEMA_VERSION = 1

export interface SeenStateInput {
  headSha: string | null
  branch: string | null
  workingTreeClean: boolean | null
  changedFileCount: number | null
  runtimeStatus: RuntimeSummary['status']
  healthStatus: ProjectHealthStatus | null
  githubStatus: GitHubAvailability | null
  ciStatus: GitHubCiSummary['status'] | null
  reviewRequestedCount: number | null
  ahead: number | null
  behind: number | null
}

export interface SeenStateSnapshot extends SeenStateInput {
  projectId: string
  seenAt: string
}

export interface SeenStateOverviewResponse {
  schemaVersion: typeof SEEN_STATE_SCHEMA_VERSION
  states: SeenStateSnapshot[]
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
  runtimeDurationMs: number
  processSnapshotDurationMs: number | null
  portSnapshotDurationMs: number | null
  runtimeCached: boolean
}

export const WORK_CONTEXT_SCHEMA_VERSION = 1
export const WORK_CONTEXT_LIMITS = {
  currentFocus: 500,
  actionText: 300,
  blocker: 1_000,
  notes: 4_000,
  actions: 50,
} as const

export interface WorkContextAction {
  id: string
  text: string
  completed: boolean
  createdAt: string
  completedAt: string | null
}

export interface WorkContext {
  projectId: string
  currentFocus: string | null
  actions: WorkContextAction[]
  blocker: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface WorkContextSaveInput {
  currentFocus: string | null
  actions: Array<{ id: string, text: string, completed: boolean }>
  blocker: string | null
  notes: string | null
}

export interface WorkContextOverviewResponse {
  schemaVersion: typeof WORK_CONTEXT_SCHEMA_VERSION
  contexts: WorkContext[]
}
