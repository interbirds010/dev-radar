import cors from '@koa/cors'
import Koa from 'koa'
import type { AgentHealth, ProjectOverviewResponse } from '@dev-radar/shared'
import {
  AGENT_VERSION,
  DISCOVERY_CACHE_TTL_MS,
  DISCOVERY_MAX_DEPTH,
  DISCOVERY_SCAN_ROOT,
  GIT_COMMAND_TIMEOUT_MS,
  GIT_INSPECTION_CONCURRENCY,
  GIT_STATUS_CACHE_TTL_MS,
  isDashboardOriginAllowed,
} from './config.js'
import { createProjectDiscoveryService, type ProjectDiscoveryService } from './project-service.js'
import { createGitAdapter } from './git-adapter.js'
import { createGitInspector } from './git-inspector.js'
import { createGitStatusService, type GitStatusService } from './git-service.js'

export interface AgentAppOptions {
  projectDiscovery?: ProjectDiscoveryService
  gitStatus?: GitStatusService
}

export function createAgentApp(options: AgentAppOptions = {}): Koa {
  const app = new Koa()
  const projectDiscovery = options.projectDiscovery ?? createProjectDiscoveryService({
    scanRoot: DISCOVERY_SCAN_ROOT,
    maxDepth: DISCOVERY_MAX_DEPTH,
    cacheTtlMs: DISCOVERY_CACHE_TTL_MS,
  })
  const gitStatus = options.gitStatus ?? createGitStatusService({
    inspector: createGitInspector(createGitAdapter({ timeoutMs: GIT_COMMAND_TIMEOUT_MS })),
    concurrency: GIT_INSPECTION_CONCURRENCY,
    cacheTtlMs: GIT_STATUS_CACHE_TTL_MS,
  })
  app.use(
    cors({
      origin: (context) => {
        const origin = context.get('Origin')
        return isDashboardOriginAllowed(origin) ? origin : ''
      },
      allowMethods: ['GET'],
    }),
  )

  app.use(async (context) => {
    if (context.method === 'GET' && context.path === '/health') {
      const health: AgentHealth = {
        ok: true,
        service: 'dev-radar-agent',
        version: AGENT_VERSION,
      }

      context.status = 200
      context.body = health
      return
    }

    if (context.method === 'GET' && context.path === '/projects') {
      const discovery = await projectDiscovery.getProjects()
      const inspection = await gitStatus.inspectProjects(discovery.projects, {
        force: context.query.refresh === '1',
      })
      const statusByRepositoryId = new Map(
        inspection.statuses.map((status) => [status.repositoryId, status]),
      )
      const response: ProjectOverviewResponse = {
        ...discovery,
        projects: discovery.projects.map((project) => ({
          ...project,
          git: statusByRepositoryId.get(project.id)!,
        })),
        gitDurationMs: inspection.durationMs,
        gitCached: inspection.cached,
      }
      context.status = 200
      context.body = response
      return
    }

    context.status = 404
    context.body = { error: 'Not found' }
  })

  return app
}
