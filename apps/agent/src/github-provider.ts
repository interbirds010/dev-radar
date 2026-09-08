import type {
  GitHubCiSummary,
  GitHubPullRequestsSummary,
  GitHubSummary,
} from '@dev-radar/shared'
import type { GitHubAdapter, GitHubAuthentication } from './github-adapter.js'
import type { GitHubRepositoryRef } from './github-remote.js'

const repositoryQuery = `
query DevRadarRepository($owner: String!, $name: String!, $reviewQuery: String!) {
  repository(owner: $owner, name: $name) {
    name
    url
    owner { login }
    defaultBranchRef {
      name
      target { ... on Commit { oid committedDate } }
    }
    pullRequests(states: OPEN, first: 10, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        number
        title
        url
        isDraft
        updatedAt
        headRefName
        baseRefName
        author { login }
        reviewRequests(first: 50) { nodes { requestedReviewer { ... on User { login } } } }
      }
    }
  }
  search(query: $reviewQuery, type: ISSUE, first: 1) { issueCount }
}`

interface RepositoryQueryResult {
  data?: {
    repository?: {
      name?: string
      url?: string
      owner?: { login?: string }
      defaultBranchRef?: {
        name?: string
        target?: { oid?: string, committedDate?: string }
      } | null
      pullRequests?: {
        totalCount?: number
        nodes?: Array<{
          number?: number
          title?: string
          url?: string
          isDraft?: boolean
          updatedAt?: string
          headRefName?: string
          baseRefName?: string
          author?: { login?: string } | null
          reviewRequests?: {
            nodes?: Array<{ requestedReviewer?: { login?: string } | null } | null>
          }
        } | null>
      }
    } | null
    search?: { issueCount?: number }
  }
}

interface WorkflowRunResult {
  status?: string
  conclusion?: string
  workflowName?: string
  updatedAt?: string
}

export interface GitHubProvider {
  checkAuthentication(): Promise<GitHubAuthentication>
  inspect(repositoryId: string, repository: GitHubRepositoryRef, userLogin: string | null): Promise<GitHubSummary>
}

export function createGitHubProvider(adapter: GitHubAdapter, now: () => Date = () => new Date()): GitHubProvider {
  return {
    checkAuthentication: () => adapter.checkAuthentication(),

    async inspect(repositoryId, repository, userLogin) {
      const metadata = await adapter.runJson<RepositoryQueryResult>([
        'api', 'graphql',
        '-f', `query=${repositoryQuery}`,
        '-F', `owner=${repository.owner}`,
        '-F', `name=${repository.name}`,
        '-F', `reviewQuery=repo:${repository.owner}/${repository.name} is:pr is:open review-requested:@me`,
      ])
      const mapped = mapRepository(metadata, userLogin)
      const ci = mapped.repository.defaultBranch
        ? await readCi(adapter, repository, mapped.repository.defaultBranch)
        : emptyCi()

      return {
        repositoryId,
        status: 'available',
        authenticated: true,
        repository: mapped.repository,
        remote: mapped.remote,
        pullRequests: mapped.pullRequests,
        ci,
        fetchedAt: now().toISOString(),
      }
    },
  }
}

export function mapRepository(result: RepositoryQueryResult, userLogin: string | null): {
  repository: NonNullable<GitHubSummary['repository']>
  remote: GitHubSummary['remote']
  pullRequests: GitHubPullRequestsSummary
} {
  const repository = result.data?.repository
  const owner = repository?.owner?.login
  const name = repository?.name
  const url = repository?.url
  if (!owner || !name || !url) throw new Error('GitHub repository metadata unavailable')

  const defaultBranch = repository.defaultBranchRef?.name ?? ''
  const sha = repository.defaultBranchRef?.target?.oid
  const updatedAt = repository.defaultBranchRef?.target?.committedDate
  const items = (repository.pullRequests?.nodes ?? []).flatMap((pullRequest) => {
    if (!pullRequest?.number || !pullRequest.title || !pullRequest.url) return []
    const reviewers = pullRequest.reviewRequests?.nodes ?? []
    return [{
      number: pullRequest.number,
      title: pullRequest.title,
      authorLogin: pullRequest.author?.login ?? null,
      headBranch: pullRequest.headRefName ?? '',
      baseBranch: pullRequest.baseRefName ?? '',
      draft: pullRequest.isDraft ?? false,
      reviewRequested: Boolean(userLogin && reviewers.some(
        (request) => request?.requestedReviewer?.login?.toLocaleLowerCase() === userLogin.toLocaleLowerCase(),
      )),
      updatedAt: pullRequest.updatedAt ?? '',
      url: pullRequest.url,
    }]
  })

  return {
    repository: { owner, name, url, defaultBranch },
    remote: sha && updatedAt ? { defaultBranchSha: sha, updatedAt } : null,
    pullRequests: {
      openCount: repository.pullRequests?.totalCount ?? items.length,
      reviewRequestedCount: result.data?.search?.issueCount ?? 0,
      items,
    },
  }
}

export function mapCiRun(run: WorkflowRunResult | null | undefined): GitHubCiSummary {
  if (!run) return emptyCi()
  const status = run.status?.toLocaleLowerCase()
  const conclusion = run.conclusion?.toLocaleLowerCase() || null
  let mappedStatus: GitHubCiSummary['status'] = 'unknown'

  if (status && status !== 'completed') mappedStatus = 'running'
  else if (conclusion && ['success', 'neutral', 'skipped'].includes(conclusion)) mappedStatus = 'passing'
  else if (conclusion && ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(conclusion)) mappedStatus = 'failing'

  return {
    status: mappedStatus,
    conclusion,
    workflowName: run.workflowName ?? null,
    updatedAt: run.updatedAt ?? null,
  }
}

async function readCi(
  adapter: GitHubAdapter,
  repository: GitHubRepositoryRef,
  defaultBranch: string,
): Promise<GitHubCiSummary> {
  try {
    const runs = await adapter.runJson<WorkflowRunResult[]>([
      'run', 'list',
      '--repo', `${repository.owner}/${repository.name}`,
      '--branch', defaultBranch,
      '--limit', '1',
      '--json', 'status,conclusion,workflowName,updatedAt',
    ])
    return mapCiRun(runs[0])
  } catch {
    return { status: 'unknown', conclusion: null, workflowName: null, updatedAt: null }
  }
}

function emptyCi(): GitHubCiSummary {
  return { status: 'none', conclusion: null, workflowName: null, updatedAt: null }
}
