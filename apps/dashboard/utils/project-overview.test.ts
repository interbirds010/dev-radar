import { describe, expect, it } from 'vitest'
import type { GitHubSummary, ProjectHealthSummary, ProjectOverview } from '@dev-radar/shared'
import {
  hasWorkingTreeChanges,
  githubUnavailableMessage,
  selectProjects,
  summarizeGitHub,
  summarizeProjects,
} from './project-overview'

function project(overrides: Partial<ProjectOverview> & Pick<ProjectOverview, 'id' | 'name'>): ProjectOverview {
  return {
    path: `C:\\code\\${overrides.name}`,
    git: {
      repositoryId: overrides.id,
      available: true,
      branch: 'main',
      detached: false,
      head: null,
      workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
      originUrl: null,
      upstream: null,
      error: null,
    },
    runtime: {
      repositoryId: overrides.id,
      status: 'stopped',
      processes: [],
      ports: [],
      primaryUrl: null,
      error: null,
    },
    ...overrides,
  }
}

const running = project({
  id: 'running',
  name: 'Console',
  runtime: {
    repositoryId: 'running',
    status: 'running',
    processes: [{ pid: 10, parentPid: null, executable: 'node.exe' }],
    ports: [{ pid: 10, port: 3000, address: '127.0.0.1' }],
    primaryUrl: 'http://localhost:3000',
    error: null,
  },
})

const dirty = project({
  id: 'dirty',
  name: 'API',
  git: {
    repositoryId: 'dirty',
    available: true,
    branch: 'feature/auth',
    detached: false,
    head: { sha: '2', shortSha: '2', subject: 'Work', committedAt: '2026-09-02T00:00:00Z' },
    workingTree: { clean: false, staged: 1, modified: 2, untracked: 0, conflicted: 0 },
    originUrl: 'https://github.com/example/api.git',
    upstream: null,
    error: null,
  },
})

const behind = project({
  id: 'behind',
  name: 'Web',
  git: {
    repositoryId: 'behind',
    available: true,
    branch: 'main',
    detached: false,
    head: { sha: '3', shortSha: '3', subject: 'Release', committedAt: '2026-09-05T00:00:00Z' },
    workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
    originUrl: null,
    upstream: { name: 'origin/main', ahead: 0, behind: 2 },
    error: null,
  },
})

const github = new Map<string, GitHubSummary>([
  ['dirty', {
    repositoryId: 'dirty',
    status: 'available',
    authenticated: true,
    repository: { owner: 'example', name: 'api', url: 'https://github.com/example/api', defaultBranch: 'main' },
    remote: { defaultBranchSha: 'remote', updatedAt: '2026-09-06T00:00:00Z' },
    pullRequests: { openCount: 2, reviewRequestedCount: 1, items: [] },
    ci: { status: 'failing', conclusion: 'failure', workflowName: 'CI', updatedAt: '2026-09-06T00:00:00Z' },
    fetchedAt: '2026-09-06T00:00:00Z',
  }],
])

function health(
  repositoryId: string,
  status: ProjectHealthSummary['status'],
  priority = 0,
): ProjectHealthSummary {
  return {
    repositoryId,
    projectName: repositoryId,
    status,
    issues: status === 'attention' ? [{
      code: priority > 700 ? 'github_ci_failing' : 'local_tracking_behind',
      severity: priority > 700 ? 'high' : 'medium',
      priority,
      source: priority > 700 ? 'github' : 'local-git',
      title: 'Needs work',
      reason: 'An actionable issue exists.',
    }] : [],
    primaryReason: status === 'healthy' ? 'No actionable issues detected.' : 'An actionable issue exists.',
    coverage: [],
    evaluatedAt: '2026-09-08T12:00:00Z',
  }
}

const healthByRepositoryId = new Map([
  ['running', health('running', 'healthy')],
  ['dirty', health('dirty', 'attention', 900)],
  ['behind', health('behind', 'attention', 600)],
])

describe('project overview', () => {
  it('summarizes actionable workspace signals', () => {
    expect(summarizeProjects([running, dirty, behind], healthByRepositoryId)).toEqual({
      total: 3,
      running: 1,
      changes: 1,
      attention: 2,
      listeningPorts: 1,
    })
  })

  it('identifies working tree changes independently from health', () => {
    expect(hasWorkingTreeChanges(dirty)).toBe(true)
  })

  it('searches metadata and applies status filters', () => {
    const projects = [running, dirty, behind]
    expect(selectProjects(projects, { search: 'feature/auth' })).toEqual([dirty])
    expect(selectProjects(projects, { search: 'github.com/example' })).toEqual([dirty])
    expect(selectProjects(projects, { filter: 'running' })).toEqual([running])
    expect(selectProjects(projects, { filter: 'changes' })).toEqual([dirty])
    expect(selectProjects(projects, { filter: 'attention', health: healthByRepositoryId })).toEqual([dirty, behind])
    expect(selectProjects(projects, { filter: 'healthy', health: healthByRepositoryId })).toEqual([running])
    expect(selectProjects(projects, { filter: 'unknown', health: healthByRepositoryId })).toEqual([])
  })

  it('supports attention, name, and recent sorting', () => {
    const projects = [running, behind, dirty]
    expect(selectProjects(projects, { health: healthByRepositoryId }).map(({ id }) => id)).toEqual(['dirty', 'behind', 'running'])
    expect(selectProjects(projects, { sort: 'name' }).map(({ id }) => id)).toEqual(['dirty', 'running', 'behind'])
    expect(selectProjects(projects, { sort: 'recent' }).map(({ id }) => id)).toEqual(['behind', 'dirty', 'running'])
  })

  it('summarizes actionable GitHub signals', () => {
    expect(summarizeGitHub([...github.values()])).toEqual({
      repositories: 1,
      openPullRequests: 2,
      reviewRequests: 1,
      failingCi: 1,
    })
  })

  it('uses evaluated health for filtering and sorting without changing local identity', () => {
    const projects = [running, dirty, behind]
    expect(selectProjects(projects, { filter: 'attention', health: healthByRepositoryId }).map(({ id }) => id)).toEqual(['dirty', 'behind'])
    expect(selectProjects(projects, { sort: 'health', health: healthByRepositoryId }).map(({ id }) => id)).toEqual(['dirty', 'behind', 'running'])
  })

  it('keeps GitHub failure copy isolated from local status', () => {
    expect(githubUnavailableMessage('unauthenticated')).toContain('Authentication required')
    expect(githubUnavailableMessage('timeout')).toContain('Local status is unaffected')
    expect(githubUnavailableMessage('unsupported')).toBe('No GitHub origin detected.')
    expect(githubUnavailableMessage('unavailable')).toContain('metadata is unavailable')
  })
})
