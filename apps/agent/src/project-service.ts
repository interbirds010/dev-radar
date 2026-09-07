import type { ProjectDiscoveryResponse } from '@dev-radar/shared'
import { discoverRepositories, type DiscoveryResult } from './discovery.js'

export interface ProjectDiscoveryServiceOptions {
  scanRoot: string
  maxDepth: number
  cacheTtlMs: number
  discover?: () => Promise<DiscoveryResult>
  now?: () => number
}

export interface ProjectDiscoveryService {
  getProjects(): Promise<ProjectDiscoveryResponse>
}

export function createProjectDiscoveryService(
  options: ProjectDiscoveryServiceOptions,
): ProjectDiscoveryService {
  const now = options.now ?? Date.now
  const scan = options.discover ?? (() => discoverRepositories({
    scanRoot: options.scanRoot,
    maxDepth: options.maxDepth,
  }))
  let cachedResult: DiscoveryResult | undefined
  let cacheExpiresAt = 0
  let activeScan: Promise<DiscoveryResult> | undefined

  async function getProjects(): Promise<ProjectDiscoveryResponse> {
    if (cachedResult && now() < cacheExpiresAt) {
      return toResponse(options.scanRoot, cachedResult, true)
    }

    activeScan ??= scan().finally(() => {
      activeScan = undefined
    })
    cachedResult = await activeScan
    cacheExpiresAt = now() + options.cacheTtlMs

    return toResponse(options.scanRoot, cachedResult, false)
  }

  return { getProjects }
}

function toResponse(
  scanRoot: string,
  result: DiscoveryResult,
  cached: boolean,
): ProjectDiscoveryResponse {
  return {
    scanRoot,
    projects: result.projects,
    warnings: result.warnings,
    durationMs: result.durationMs,
    cached,
  }
}
