import { describe, expect, it } from 'vitest'
import type { GitHubSummary, GitStatusSummary, ProjectSummary } from '@dev-radar/shared'
import { GitHubCommandError, mapAuthenticationStatus } from './github-adapter.js'
import type { GitHubProvider } from './github-provider.js'
import { createGitHubService } from './github-service.js'

function project(id: string, name = id): ProjectSummary {
  return { id, name, path: `C:\\code\\${id}` }
}

function git(id: string, originUrl = `https://github.com/acme/${id}.git`): GitStatusSummary {
  return {
    repositoryId: id,
    available: true,
    branch: 'main',
    detached: false,
    head: null,
    workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
    originUrl,
    upstream: null,
    error: null,
  }
}

function summary(repositoryId: string): GitHubSummary {
  return {
    repositoryId,
    status: 'available',
    authenticated: true,
    repository: { owner: 'acme', name: repositoryId, url: `https://github.com/acme/${repositoryId}`, defaultBranch: 'main' },
    remote: { defaultBranchSha: 'abc', updatedAt: '2026-09-08T00:00:00Z' },
    pullRequests: { openCount: 0, reviewRequestedCount: 0, items: [] },
    ci: { status: 'none', conclusion: null, workflowName: null, updatedAt: null },
    fetchedAt: '2026-09-08T00:00:00Z',
  }
}

function provider(inspect: GitHubProvider['inspect'] = async (id) => summary(id)): GitHubProvider {
  return {
    checkAuthentication: async () => mapAuthenticationStatus('authenticated', 'viewer'),
    inspect,
  }
}

describe('GitHub service', () => {
  it('returns unauthenticated without inspecting repositories', async () => {
    let inspected = false
    const service = createGitHubService({
      provider: {
        checkAuthentication: async () => mapAuthenticationStatus('unauthenticated'),
        inspect: async () => { inspected = true; return summary('one') },
      },
      concurrency: 2,
      cacheTtlMs: 45_000,
    })
    const result = await service.inspectProjects([project('one')], [git('one')])
    expect(result.projects[0]?.status).toBe('unauthenticated')
    expect(inspected).toBe(false)
  })

  it('maps command timeouts without throwing', async () => {
    const service = createGitHubService({
      provider: provider(async () => { throw new GitHubCommandError('timeout', null) }),
      concurrency: 2,
      cacheTtlMs: 45_000,
    })
    expect((await service.inspectProjects([project('one')], [git('one')])).projects[0]?.status).toBe('timeout')
  })

  it('isolates a repository failure from the batch', async () => {
    const service = createGitHubService({
      provider: provider(async (id) => {
        if (id === 'broken') throw new Error('network')
        return summary(id)
      }),
      concurrency: 2,
      cacheTtlMs: 45_000,
    })
    const result = await service.inspectProjects(
      [project('broken'), project('healthy')],
      [git('broken'), git('healthy')],
    )
    expect(result.projects.map(({ status }) => status)).toEqual(['unavailable', 'available'])
  })

  it('bounds repository concurrency', async () => {
    let active = 0
    let maximum = 0
    const service = createGitHubService({
      provider: provider(async (id) => {
        active += 1
        maximum = Math.max(maximum, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return summary(id)
      }),
      concurrency: 2,
      cacheTtlMs: 45_000,
    })
    const projects = ['a', 'b', 'c', 'd'].map((id) => project(id))
    await service.inspectProjects(projects, projects.map(({ id }) => git(id)))
    expect(maximum).toBe(2)
  })

  it('reuses fresh cache entries', async () => {
    let calls = 0
    const service = createGitHubService({
      provider: provider(async (id) => { calls += 1; return summary(id) }),
      concurrency: 2,
      cacheTtlMs: 45_000,
      now: () => 1_000,
    })
    await service.inspectProjects([project('one')], [git('one')])
    const cached = await service.inspectProjects([project('one')], [git('one')])
    expect(calls).toBe(1)
    expect(cached.cached).toBe(true)
  })

  it('bypasses cache on forced refresh', async () => {
    let calls = 0
    const service = createGitHubService({
      provider: provider(async (id) => { calls += 1; return summary(id) }),
      concurrency: 2,
      cacheTtlMs: 45_000,
      now: () => 1_000,
    })
    await service.inspectProjects([project('one')], [git('one')])
    await service.inspectProjects([project('one')], [git('one')], { force: true })
    expect(calls).toBe(2)
  })

  it('keeps duplicate project names isolated by repository id', async () => {
    const projects = [project('first', 'Console'), project('second', 'Console')]
    const result = await createGitHubService({ provider: provider(), concurrency: 2, cacheTtlMs: 45_000 })
      .inspectProjects(projects, projects.map(({ id }) => git(id)))
    expect(result.projects.map(({ repositoryId }) => repositoryId)).toEqual(['first', 'second'])
  })

  it('marks non-GitHub remotes unsupported without authentication', async () => {
    let authCalls = 0
    const customProvider = provider()
    customProvider.checkAuthentication = async () => {
      authCalls += 1
      return mapAuthenticationStatus('authenticated')
    }
    const result = await createGitHubService({ provider: customProvider, concurrency: 2, cacheTtlMs: 45_000 })
      .inspectProjects([project('one')], [git('one', 'https://gitlab.com/acme/one.git')])
    expect(result.projects[0]?.status).toBe('unsupported')
    expect(authCalls).toBe(0)
  })

  it('never serializes credentials or raw command errors', async () => {
    const secret = 'gho_not-a-real-token'
    const service = createGitHubService({
      provider: provider(async () => { throw new Error(secret) }),
      concurrency: 1,
      cacheTtlMs: 45_000,
    })
    const result = await service.inspectProjects([project('one')], [git('one')])
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(new GitHubCommandError('command-failed', 1).message).not.toContain(secret)
  })
})
