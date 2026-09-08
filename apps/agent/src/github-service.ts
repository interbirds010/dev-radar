import type {
  GitHubAvailability,
  GitHubOverviewResponse,
  GitHubSummary,
  GitStatusSummary,
  ProjectSummary,
} from '@dev-radar/shared'
import { GitHubCommandError } from './github-adapter.js'
import type { GitHubProvider } from './github-provider.js'
import { parseGitHubRemote } from './github-remote.js'

export interface GitHubService {
  inspectProjects(
    projects: readonly ProjectSummary[],
    gitStatuses: readonly GitStatusSummary[],
    options?: { force?: boolean },
  ): Promise<GitHubOverviewResponse>
}

export interface GitHubServiceOptions {
  provider: GitHubProvider
  concurrency: number
  cacheTtlMs: number
  now?: () => number
}

interface CacheEntry {
  summary: GitHubSummary
  expiresAt: number
}

export function createGitHubService(options: GitHubServiceOptions): GitHubService {
  const cache = new Map<string, CacheEntry>()
  const now = options.now ?? Date.now

  return {
    async inspectProjects(projects, gitStatuses, inspectionOptions = {}) {
      const startedAt = performance.now()
      const gitByRepositoryId = new Map(gitStatuses.map((status) => [status.repositoryId, status]))
      const requests = projects.map((project) => ({
        project,
        repository: parseGitHubRemote(gitByRepositoryId.get(project.id)?.originUrl ?? null),
      }))
      const misses = requests.filter(({ project, repository }) => {
        if (!repository) return false
        const cached = cache.get(project.path)
        return inspectionOptions.force || !cached || now() >= cached.expiresAt
      })

      let authFailure: GitHubAvailability | null = null
      let userLogin: string | null = null
      if (misses.length) {
        try {
          const authentication = await options.provider.checkAuthentication()
          if (!authentication.available) authFailure = 'unavailable'
          else if (!authentication.authenticated) authFailure = 'unauthenticated'
          userLogin = authentication.userLogin
        } catch (error) {
          authFailure = commandFailureStatus(error)
        }
      }

      const outcomes = await mapWithConcurrency(
        requests,
        Math.max(1, options.concurrency),
        async ({ project, repository }) => {
          if (!repository) return { summary: emptySummary(project.id, 'unsupported'), cached: true }
          const cached = cache.get(project.path)
          if (!inspectionOptions.force && cached && now() < cached.expiresAt) {
            return { summary: cached.summary, cached: true }
          }

          let summary: GitHubSummary
          if (authFailure) {
            summary = emptySummary(project.id, authFailure)
          } else {
            try {
              summary = await options.provider.inspect(project.id, repository, userLogin)
            } catch (error) {
              summary = emptySummary(project.id, commandFailureStatus(error))
            }
          }
          cache.set(project.path, { summary, expiresAt: now() + options.cacheTtlMs })
          return { summary, cached: false }
        },
      )

      return {
        projects: outcomes.map((outcome) => outcome.summary),
        durationMs: Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10),
        cached: outcomes.length > 0 && outcomes.every((outcome) => outcome.cached),
      }
    },
  }
}

export function emptySummary(repositoryId: string, status: Exclude<GitHubAvailability, 'available'>): GitHubSummary {
  return {
    repositoryId,
    status,
    authenticated: status === 'unauthenticated' ? false : null,
    repository: null,
    remote: null,
    pullRequests: null,
    ci: null,
    fetchedAt: null,
  }
}

function commandFailureStatus(error: unknown): Exclude<GitHubAvailability, 'available' | 'unsupported' | 'unauthenticated'> {
  return error instanceof GitHubCommandError && error.reason === 'timeout' ? 'timeout' : 'unavailable'
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++
      results[currentIndex] = await mapper(items[currentIndex]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}
