import cors from '@koa/cors'
import Koa from 'koa'
import type {
  AgentHealth,
  GitHubOverviewResponse,
  ProjectHealthOverviewResponse,
  ProjectOverviewResponse,
} from '@dev-radar/shared'
import {
  AGENT_VERSION,
  DISCOVERY_CACHE_TTL_MS,
  DISCOVERY_MAX_DEPTH,
  DISCOVERY_SCAN_ROOT,
  GIT_COMMAND_TIMEOUT_MS,
  GIT_INSPECTION_CONCURRENCY,
  GIT_STATUS_CACHE_TTL_MS,
  GITHUB_COMMAND_TIMEOUT_MS,
  GITHUB_INSPECTION_CONCURRENCY,
  GITHUB_STATUS_CACHE_TTL_MS,
  RUNTIME_COMMAND_TIMEOUT_MS,
  RUNTIME_PROCESS_TREE_MAX_DEPTH,
  RUNTIME_SNAPSHOT_CACHE_TTL_MS,
  isDashboardOriginAllowed,
} from './config.js'
import { createProjectDiscoveryService, type ProjectDiscoveryService } from './project-service.js'
import { createGitAdapter } from './git-adapter.js'
import { createGitInspector } from './git-inspector.js'
import { createGitStatusService, type GitStatusService } from './git-service.js'
import { createGitHubAdapter } from './github-adapter.js'
import { createGitHubProvider } from './github-provider.js'
import { createGitHubService, emptySummary, type GitHubService } from './github-service.js'
import { evaluateProjectHealth } from './health-evaluator.js'
import { createPowerShellRunner, createWindowsRuntimeAdapter } from './process-adapter.js'
import { createRuntimeService, type RuntimeService } from './runtime-service.js'

export interface AgentAppOptions {
  projectDiscovery?: ProjectDiscoveryService
  gitStatus?: GitStatusService
  github?: GitHubService
  runtime?: RuntimeService
  now?: () => Date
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
  const github = options.github ?? createGitHubService({
    provider: createGitHubProvider(createGitHubAdapter({ timeoutMs: GITHUB_COMMAND_TIMEOUT_MS })),
    concurrency: GITHUB_INSPECTION_CONCURRENCY,
    cacheTtlMs: GITHUB_STATUS_CACHE_TTL_MS,
  })
  const runtime = options.runtime ?? createRuntimeService({
    adapter: createWindowsRuntimeAdapter(createPowerShellRunner({
      timeoutMs: RUNTIME_COMMAND_TIMEOUT_MS,
    })),
    cacheTtlMs: RUNTIME_SNAPSHOT_CACHE_TTL_MS,
    maxTreeDepth: RUNTIME_PROCESS_TREE_MAX_DEPTH,
  })
  const now = options.now ?? (() => new Date())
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
      const force = context.query.refresh === '1'
      const [inspection, runtimeInspection] = await Promise.all([
        gitStatus.inspectProjects(discovery.projects, { force }),
        runtime.inspectProjects(discovery.projects, { force }),
      ])
      const statusByRepositoryId = new Map(
        inspection.statuses.map((status) => [status.repositoryId, status]),
      )
      const runtimeByRepositoryId = new Map(
        runtimeInspection.statuses.map((status) => [status.repositoryId, status]),
      )
      const response: ProjectOverviewResponse = {
        ...discovery,
        projects: discovery.projects.map((project) => ({
          ...project,
          git: statusByRepositoryId.get(project.id)!,
          runtime: runtimeByRepositoryId.get(project.id)!,
        })),
        gitDurationMs: inspection.durationMs,
        gitCached: inspection.cached,
        runtimeDurationMs: runtimeInspection.durationMs,
        processSnapshotDurationMs: runtimeInspection.processSnapshotDurationMs,
        portSnapshotDurationMs: runtimeInspection.portSnapshotDurationMs,
        runtimeCached: runtimeInspection.cached,
      }
      context.status = 200
      context.body = response
      return
    }

    if (context.method === 'GET' && context.path === '/github-overview') {
      const discovery = await projectDiscovery.getProjects()
      const inspection = await gitStatus.inspectProjects(discovery.projects)
      const response: GitHubOverviewResponse = await github.inspectProjects(
        discovery.projects,
        inspection.statuses,
        { force: context.query.refresh === '1' },
      )
      context.status = 200
      context.body = response
      return
    }

    if (context.method === 'GET' && context.path === '/project-health') {
      const startedAt = performance.now()
      const discovery = await projectDiscovery.getProjects()
      const [inspection, runtimeInspection] = await Promise.all([
        gitStatus.inspectProjects(discovery.projects),
        runtime.inspectProjects(discovery.projects),
      ])
      const githubInspection = await github.inspectProjects(discovery.projects, inspection.statuses)
      const gitByRepositoryId = new Map(inspection.statuses.map((status) => [status.repositoryId, status]))
      const runtimeByRepositoryId = new Map(runtimeInspection.statuses.map((status) => [status.repositoryId, status]))
      const githubByRepositoryId = new Map(githubInspection.projects.map((summary) => [summary.repositoryId, summary]))
      const evaluatedAt = now()
      const response: ProjectHealthOverviewResponse = {
        projects: discovery.projects.map((project) => evaluateProjectHealth({
          ...project,
          git: gitByRepositoryId.get(project.id)!,
          runtime: runtimeByRepositoryId.get(project.id)!,
        }, githubByRepositoryId.get(project.id) ?? emptySummary(project.id, 'unsupported'), { evaluatedAt })),
        evaluatedAt: evaluatedAt.toISOString(),
        durationMs: Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10),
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
