import type { GitStatusSummary, ProjectSummary } from '@dev-radar/shared'
import { unavailableStatus, type GitInspector } from './git-inspector.js'

export interface GitInspectionBatch {
  statuses: GitStatusSummary[]
  durationMs: number
  cached: boolean
}

export interface GitStatusService {
  inspectProjects(
    projects: readonly ProjectSummary[],
    options?: { force?: boolean },
  ): Promise<GitInspectionBatch>
}

export interface GitStatusServiceOptions {
  inspector: GitInspector
  concurrency: number
  cacheTtlMs: number
  now?: () => number
}

interface CacheEntry {
  status: GitStatusSummary
  expiresAt: number
}

export function createGitStatusService(options: GitStatusServiceOptions): GitStatusService {
  const cache = new Map<string, CacheEntry>()
  const now = options.now ?? Date.now

  return {
    async inspectProjects(projects, inspectionOptions = {}) {
      const startedAt = performance.now()
      const outcomes = await mapWithConcurrency(
        projects,
        Math.max(1, options.concurrency),
        async (project) => {
          const cached = cache.get(project.path)
          if (!inspectionOptions.force && cached && now() < cached.expiresAt) {
            return { status: cached.status, cached: true }
          }

          let status: GitStatusSummary
          try {
            status = await options.inspector.inspect(project)
          } catch {
            status = unavailableStatus(project.id, 'unavailable')
          }
          cache.set(project.path, { status, expiresAt: now() + options.cacheTtlMs })
          return { status, cached: false }
        },
      )

      return {
        statuses: outcomes.map((outcome) => outcome.status),
        durationMs: Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10),
        cached: outcomes.length > 0 && outcomes.every((outcome) => outcome.cached),
      }
    },
  }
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
      const currentIndex = nextIndex
      nextIndex += 1
      results[currentIndex] = await mapper(items[currentIndex]!)
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  )
  return results
}
