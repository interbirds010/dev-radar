import cors from '@koa/cors'
import Koa from 'koa'
import type {
  AgentHealth,
  GitHubOverviewResponse,
  GitHubSummary,
  ProjectHealthOverviewResponse,
  ProjectOpenAction,
  ProjectOverviewResponse,
  RuntimeSummary,
  SeenStateInput,
} from '@dev-radar/shared'
import {
  AGENT_VERSION,
  DISCOVERY_CACHE_TTL_MS,
  DISCOVERY_MAX_DEPTH,
  DISCOVERY_SCAN_ROOT,
  GIT_COMMAND_TIMEOUT_MS,
  GIT_INSPECTION_CONCURRENCY,
  GIT_REVERT_COMMAND_TIMEOUT_MS,
  GIT_PUSH_COMMAND_TIMEOUT_MS,
  GIT_STATUS_CACHE_TTL_MS,
  GITHUB_COMMAND_TIMEOUT_MS,
  GITHUB_INSPECTION_CONCURRENCY,
  GITHUB_STATUS_CACHE_TTL_MS,
  RUNTIME_COMMAND_TIMEOUT_MS,
  RUNTIME_PROCESS_TREE_MAX_DEPTH,
  RUNTIME_SNAPSHOT_CACHE_TTL_MS,
  isDashboardOriginAllowed,
  WORK_CONTEXT_DATA_DIR,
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
import { createWorkContextStorage, WorkContextStorageError, type WorkContextStorage } from './work-context-storage.js'
import { parseWorkContextInput } from './work-context-validation.js'
import { inspectProjectIdentity } from './project-identity.js'
import { createRecentCommitsInspector, type RecentCommitsInspector } from './recent-commits.js'
import { createSeenStateStorage, SeenStateStorageError, type SeenStateStorage } from './seen-state-storage.js'
import { createQuickActionService, QuickActionError, type QuickActionService } from './quick-action.js'
import { createSafeGitRevertService, SafeGitRevertError, type SafeGitRevertService } from './safe-git-revert.js'
import { createSafeGitPushService, SafeGitPushError, type SafeGitPushService } from './safe-git-push.js'
import { createRepositoryWriteLock } from './repository-write-lock.js'

export interface AgentAppOptions {
  projectDiscovery?: ProjectDiscoveryService
  gitStatus?: GitStatusService
  github?: GitHubService
  runtime?: RuntimeService
  now?: () => Date
  workContexts?: WorkContextStorage
  projectIdentity?: typeof inspectProjectIdentity
  recentCommits?: RecentCommitsInspector
  seenStates?: SeenStateStorage
  quickActions?: QuickActionService
  safeGitRevert?: SafeGitRevertService
  safeGitPush?: SafeGitPushService
}

export function createAgentApp(options: AgentAppOptions = {}): Koa {
  const app = new Koa()
  const projectDiscovery = options.projectDiscovery ?? createProjectDiscoveryService({
    scanRoot: DISCOVERY_SCAN_ROOT,
    maxDepth: DISCOVERY_MAX_DEPTH,
    cacheTtlMs: DISCOVERY_CACHE_TTL_MS,
  })
  const gitAdapter = createGitAdapter({ timeoutMs: GIT_COMMAND_TIMEOUT_MS })
  const gitStatus = options.gitStatus ?? createGitStatusService({
    inspector: createGitInspector(gitAdapter),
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
  const workContexts = options.workContexts ?? createWorkContextStorage({ dataDirectory: WORK_CONTEXT_DATA_DIR, now })
  const projectIdentity = options.projectIdentity ?? inspectProjectIdentity
  const recentCommits = options.recentCommits ?? createRecentCommitsInspector(gitAdapter)
  const seenStates = options.seenStates ?? createSeenStateStorage({ dataDirectory: WORK_CONTEXT_DATA_DIR, now })
  const quickActions = options.quickActions ?? createQuickActionService()
  const repositoryWriteLock = createRepositoryWriteLock()
  const safeGitRevert = options.safeGitRevert ?? createSafeGitRevertService(createGitAdapter({ timeoutMs: GIT_REVERT_COMMAND_TIMEOUT_MS }), repositoryWriteLock)
  const safeGitPush = options.safeGitPush ?? createSafeGitPushService(createGitAdapter({ timeoutMs: GIT_PUSH_COMMAND_TIMEOUT_MS }), repositoryWriteLock)
  app.use(
    cors({
      origin: (context) => {
        const origin = context.get('Origin')
        return isDashboardOriginAllowed(origin) ? origin : ''
      },
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowHeaders: ['Content-Type'],
    }),
  )

  app.use(async (context) => {
    try {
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
      const [inspection, runtimeInspection, identities] = await Promise.all([
        gitStatus.inspectProjects(discovery.projects, { force }),
        runtime.inspectProjects(discovery.projects, { force }),
        Promise.all(discovery.projects.map(projectIdentity)),
      ])
      const statusByRepositoryId = new Map(
        inspection.statuses.map((status) => [status.repositoryId, status]),
      )
      const runtimeByRepositoryId = new Map(
        runtimeInspection.statuses.map((status) => [status.repositoryId, status]),
      )
      const response: ProjectOverviewResponse = {
        ...discovery,
        projects: discovery.projects.map((project, index) => ({
          ...project,
          identity: identities[index] ?? { category: null, stack: [] },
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

    if (context.method === 'GET' && context.path === '/work-contexts') {
      const discovery = await projectDiscovery.getProjects()
      const projectIds = new Set(discovery.projects.map(project => project.id))
      const response = await workContexts.getAll()
      context.status = 200
      context.body = { ...response, contexts: response.contexts.filter(item => projectIds.has(item.projectId)) }
      return
    }

    if (context.method === 'GET' && context.path === '/seen-states') {
      const discovery = await projectDiscovery.getProjects()
      const projectIds = new Set(discovery.projects.map(project => project.id))
      const response = await seenStates.getAll()
      context.status = 200
      context.body = { ...response, states: response.states.filter(item => projectIds.has(item.projectId)) }
      return
    }

    const seenStateMatch = context.path.match(/^\/seen-states\/([^/]+)$/)
    if (seenStateMatch) {
      const projectId = decodeURIComponent(seenStateMatch[1]!)
      const discovery = await projectDiscovery.getProjects()
      if (!discovery.projects.some(project => project.id === projectId)) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      if (context.method === 'GET') {
        context.status = 200
        context.body = { state: await seenStates.get(projectId) }
        return
      }
      if (context.method === 'PUT') {
        context.status = 200
        context.body = { state: await seenStates.save(projectId, await readJsonBody(context.req) as SeenStateInput) }
        return
      }
    }

    const recentCommitsMatch = context.path.match(/^\/projects\/([^/]+)\/recent-commits$/)
    if (context.method === 'GET' && recentCommitsMatch) {
      const projectId = decodeURIComponent(recentCommitsMatch[1]!)
      const discovery = await projectDiscovery.getProjects()
      const project = discovery.projects.find(item => item.id === projectId)
      if (!project) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      context.status = 200
      context.body = await recentCommits.inspect(project)
      return
    }

    const openActionMatch = context.path.match(/^\/projects\/([^/]+)\/actions\/open$/)
    if (context.method === 'POST' && openActionMatch) {
      const projectId = decodeURIComponent(openActionMatch[1]!)
      const action = parseProjectOpenAction(await readJsonBody(context.req))
      const discovery = await projectDiscovery.getProjects()
      const project = discovery.projects.find(item => item.id === projectId)
      if (!project) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }

      let runtimeSummary: RuntimeSummary | undefined
      let githubSummary: GitHubSummary | undefined
      if (action === 'runtime-url') {
        runtimeSummary = (await runtime.inspectProjects([project])).statuses[0]
      }
      if (action === 'github') {
        const inspection = await gitStatus.inspectProjects([project])
        githubSummary = (await github.inspectProjects([project], inspection.statuses)).projects[0]
      }
      context.status = 200
      context.body = await quickActions.execute({ action, project, runtime: runtimeSummary, github: githubSummary })
      return
    }

    const revertPreviewMatch = context.path.match(/^\/projects\/([^/]+)\/git\/revert-preview\/([^/]+)$/)
    if (context.method === 'GET' && revertPreviewMatch) {
      const projectId = decodeURIComponent(revertPreviewMatch[1]!)
      const targetCommitSha = decodeURIComponent(revertPreviewMatch[2]!)
      const discovery = await projectDiscovery.getProjects()
      const project = discovery.projects.find(item => item.id === projectId)
      if (!project) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      context.status = 200
      context.body = await safeGitRevert.preview(project, targetCommitSha)
      return
    }

    const revertExecuteMatch = context.path.match(/^\/projects\/([^/]+)\/git\/revert$/)
    if (context.method === 'POST' && revertExecuteMatch) {
      const projectId = decodeURIComponent(revertExecuteMatch[1]!)
      const input = parseGitRevertInput(await readJsonBody(context.req))
      const discovery = await projectDiscovery.getProjects()
      const project = discovery.projects.find(item => item.id === projectId)
      if (!project) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      context.status = 200
      context.body = await safeGitRevert.execute(project, input.targetCommitSha, input.expectedHeadSha)
      return
    }

    const pushPreviewMatch = context.path.match(/^\/projects\/([^/]+)\/git\/push-preview$/)
    if (context.method === 'GET' && pushPreviewMatch) {
      const projectId = decodeURIComponent(pushPreviewMatch[1]!)
      const discovery = await projectDiscovery.getProjects()
      const project = discovery.projects.find(item => item.id === projectId)
      if (!project) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      context.status = 200
      context.body = await safeGitPush.preview(project)
      return
    }

    const pushExecuteMatch = context.path.match(/^\/projects\/([^/]+)\/git\/push$/)
    if (context.method === 'POST' && pushExecuteMatch) {
      const projectId = decodeURIComponent(pushExecuteMatch[1]!)
      const input = parseGitPushInput(await readJsonBody(context.req))
      const discovery = await projectDiscovery.getProjects()
      const project = discovery.projects.find(item => item.id === projectId)
      if (!project) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      context.status = 200
      context.body = await safeGitPush.execute(project, input.expectedHeadSha, input.expectedRemoteHeadSha)
      return
    }

    const workContextMatch = context.path.match(/^\/work-contexts\/([^/]+)$/)
    if (workContextMatch) {
      const projectId = decodeURIComponent(workContextMatch[1]!)
      const discovery = await projectDiscovery.getProjects()
      if (!discovery.projects.some(project => project.id === projectId)) {
        context.status = 404
        context.body = { error: { code: 'project_not_found', message: 'Project not found' } }
        return
      }
      if (context.method === 'GET') {
        context.status = 200
        context.body = { context: await workContexts.get(projectId) }
        return
      }
      if (context.method === 'PUT') {
        const input = parseWorkContextInput(await readJsonBody(context.req))
        context.status = 200
        context.body = { context: await workContexts.save(projectId, input) }
        return
      }
      if (context.method === 'DELETE') {
        await workContexts.delete(projectId)
        context.status = 204
        return
      }
    }

    context.status = 404
    context.body = { error: 'Not found' }
    } catch (error) {
      if ((error instanceof TypeError || error instanceof URIError) && (context.path.startsWith('/work-contexts/') || context.path.startsWith('/seen-states/'))) {
        context.status = 400
        context.body = { error: { code: 'invalid_request', message: 'Invalid request' } }
        return
      }
      if (error instanceof WorkContextStorageError) {
        context.status = 503
        context.body = { error: { code: `storage_${error.code}`, message: 'Work Context storage is unavailable' } }
        return
      }
      if (error instanceof SeenStateStorageError) {
        context.status = 503
        context.body = { error: { code: `storage_${error.code}`, message: 'Seen state storage is unavailable' } }
        return
      }
      if (error instanceof QuickActionError) {
        context.status = 409
        context.body = { error: { code: error.code, message: error.safeMessage } }
        return
      }
      if ((error instanceof TypeError || error instanceof URIError) && context.path.includes('/actions/open')) {
        context.status = 400
        context.body = { error: { code: 'invalid_request', message: 'Invalid request' } }
        return
      }
      if (error instanceof SafeGitRevertError) {
        context.status = error.code === 'invalid_commit_sha' ? 400 : 409
        context.body = { error: { code: error.code, message: error.safeMessage } }
        return
      }
      if ((error instanceof TypeError || error instanceof URIError) && context.path.includes('/git/revert')) {
        context.status = 400
        context.body = { error: { code: 'invalid_request', message: 'Invalid request' } }
        return
      }
      if (error instanceof SafeGitPushError) {
        context.status = error.code === 'invalid_commit_sha' ? 400 : 409
        context.body = { error: { code: error.code, message: error.safeMessage } }
        return
      }
      if ((error instanceof TypeError || error instanceof URIError) && context.path.includes('/git/push')) {
        context.status = 400
        context.body = { error: { code: 'invalid_request', message: 'Invalid request' } }
        return
      }
      throw error
    }
  })

  return app
}

function parseProjectOpenAction(input: unknown): ProjectOpenAction {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new TypeError('Invalid action request')
  const keys = Object.keys(input)
  if (keys.length !== 1 || keys[0] !== 'action') throw new TypeError('Invalid action request')
  const action = (input as { action?: unknown }).action
  if (typeof action !== 'string' || !['vscode', 'folder', 'terminal', 'runtime-url', 'github'].includes(action)) throw new TypeError('Invalid action request')
  return action as ProjectOpenAction
}

function parseGitRevertInput(input: unknown): { targetCommitSha: string, expectedHeadSha: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new TypeError('Invalid revert request')
  const keys = Object.keys(input).sort()
  if (keys.length !== 2 || keys[0] !== 'expectedHeadSha' || keys[1] !== 'targetCommitSha') throw new TypeError('Invalid revert request')
  const { targetCommitSha, expectedHeadSha } = input as Record<string, unknown>
  if (typeof targetCommitSha !== 'string' || typeof expectedHeadSha !== 'string') throw new TypeError('Invalid revert request')
  return { targetCommitSha, expectedHeadSha }
}

function parseGitPushInput(input: unknown): { expectedHeadSha: string, expectedRemoteHeadSha: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new TypeError('Invalid push request')
  const keys = Object.keys(input).sort()
  if (keys.length !== 2 || keys[0] !== 'expectedHeadSha' || keys[1] !== 'expectedRemoteHeadSha') throw new TypeError('Invalid push request')
  const { expectedHeadSha, expectedRemoteHeadSha } = input as Record<string, unknown>
  if (typeof expectedHeadSha !== 'string' || typeof expectedRemoteHeadSha !== 'string') throw new TypeError('Invalid push request')
  return { expectedHeadSha, expectedRemoteHeadSha }
}

async function readJsonBody(request: Koa.Request['req']): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > 32_768) throw new TypeError('Request body too large')
    chunks.push(buffer)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown }
  catch { throw new TypeError('Invalid JSON') }
}
