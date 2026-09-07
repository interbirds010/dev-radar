import type { ProjectSummary, RuntimeSummary } from '@dev-radar/shared'
import { RuntimeSnapshotError, type RuntimeAdapter } from './process-adapter.js'
import { inspectProjectRuntimes, unknownRuntime } from './runtime-inspector.js'

export interface RuntimeInspectionBatch {
  statuses: RuntimeSummary[]
  durationMs: number
  processSnapshotDurationMs: number | null
  portSnapshotDurationMs: number | null
  cached: boolean
}

export interface RuntimeService {
  inspectProjects(
    projects: readonly ProjectSummary[],
    options?: { force?: boolean },
  ): Promise<RuntimeInspectionBatch>
}

export function createRuntimeService(options: {
  adapter: RuntimeAdapter
  cacheTtlMs: number
  maxTreeDepth: number
  now?: () => number
}): RuntimeService {
  const now = options.now ?? Date.now
  let cache: { key: string; expiresAt: number; result: RuntimeInspectionBatch } | null = null

  return {
    async inspectProjects(projects, inspectionOptions = {}) {
      const key = projects.map((project) => `${project.id}\0${project.path}`).join('\0')
      if (!inspectionOptions.force && cache?.key === key && now() < cache.expiresAt) {
        return { ...cache.result, durationMs: 0, cached: true }
      }

      const startedAt = performance.now()
      let result: RuntimeInspectionBatch
      try {
        const snapshot = await options.adapter.capture()
        result = {
          statuses: inspectProjectRuntimes(projects, snapshot, options.maxTreeDepth),
          durationMs: elapsedSince(startedAt),
          processSnapshotDurationMs: snapshot.processDurationMs,
          portSnapshotDurationMs: snapshot.portDurationMs,
          cached: false,
        }
      } catch (error) {
        const reason = error instanceof RuntimeSnapshotError ? error.reason : 'unavailable'
        result = {
          statuses: projects.map((project) => unknownRuntime(project.id, reason)),
          durationMs: elapsedSince(startedAt),
          processSnapshotDurationMs: null,
          portSnapshotDurationMs: null,
          cached: false,
        }
      }

      cache = { key, expiresAt: now() + options.cacheTtlMs, result }
      return result
    },
  }
}

function elapsedSince(startedAt: number): number {
  return Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10)
}
