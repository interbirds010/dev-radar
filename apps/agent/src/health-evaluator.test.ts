import { describe, expect, it } from 'vitest'
import type { GitHubSummary, ProjectOverview } from '@dev-radar/shared'
import { evaluateProjectHealth } from './health-evaluator.js'

const evaluatedAt = new Date('2026-09-08T12:00:00Z')

function local(overrides: Partial<ProjectOverview> = {}): ProjectOverview {
  return {
    id: 'repo-1',
    name: 'Radar',
    path: 'C:\\code\\radar',
    git: {
      repositoryId: 'repo-1',
      available: true,
      branch: 'main',
      detached: false,
      head: { sha: 'local', shortSha: 'local', subject: 'Work', committedAt: '2026-09-08T10:00:00Z' },
      workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
      originUrl: 'https://github.com/acme/radar.git',
      upstream: { name: 'origin/main', ahead: 0, behind: 0 },
      error: null,
    },
    runtime: {
      repositoryId: 'repo-1',
      status: 'stopped',
      processes: [],
      ports: [],
      primaryUrl: null,
      error: null,
    },
    ...overrides,
  }
}

function github(overrides: Partial<GitHubSummary> = {}): GitHubSummary {
  return {
    repositoryId: 'repo-1',
    status: 'available',
    authenticated: true,
    repository: { owner: 'acme', name: 'radar', url: 'https://github.com/acme/radar', defaultBranch: 'main' },
    remote: { defaultBranchSha: 'remote', updatedAt: '2026-09-08T11:00:00Z' },
    pullRequests: { openCount: 0, reviewRequestedCount: 0, items: [] },
    ci: { status: 'passing', conclusion: 'success', workflowName: 'CI', updatedAt: '2026-09-08T11:00:00Z' },
    fetchedAt: '2026-09-08T11:59:30Z',
    ...overrides,
  }
}

describe('project health evaluator', () => {
  const issueCases = [
    {
      name: 'conflict',
      expected: ['git_conflict', 'critical'],
      project: local({ git: { ...local().git, workingTree: { clean: false, staged: 0, modified: 0, untracked: 0, conflicted: 2 } } }),
      remote: github(),
    },
    { name: 'CI failing', expected: ['github_ci_failing', 'high'], project: local(), remote: github({ ci: { status: 'failing', conclusion: 'failure', workflowName: 'CI', updatedAt: '2026-09-08T11:00:00Z' } }) },
    { name: 'review requested', expected: ['github_review_requested', 'high'], project: local(), remote: github({ pullRequests: { openCount: 2, reviewRequestedCount: 1, items: [] } }) },
    { name: 'tracking behind', expected: ['local_tracking_behind', 'medium'], project: local({ git: { ...local().git, upstream: { name: 'origin/main', ahead: 0, behind: 3 } } }), remote: github() },
    { name: 'Git unavailable', expected: ['local_git_unavailable', 'medium'], project: local({ git: { ...local().git, available: false, workingTree: null, error: 'unavailable' } }), remote: github({ status: 'unsupported', authenticated: null, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null }) },
    { name: 'runtime unknown', expected: ['runtime_unknown', 'medium'], project: local({ runtime: { ...local().runtime, status: 'unknown', error: 'timeout' } }), remote: github() },
  ] as const

  for (const testCase of issueCases) {
    it(`creates the ${testCase.name} issue`, () => {
      const result = evaluateProjectHealth(testCase.project, testCase.remote, { evaluatedAt })
      expect([result.issues[0]?.code, result.issues[0]?.severity]).toEqual(testCase.expected)
      expect(result.status).toBe('attention')
    })
  }

  it('orders multiple issues deterministically and selects the first reason', () => {
    const project = local({
      git: {
        ...local().git,
        workingTree: { clean: false, staged: 1, modified: 0, untracked: 0, conflicted: 1 },
        upstream: { name: 'origin/main', ahead: 0, behind: 2 },
      },
      runtime: { ...local().runtime, status: 'unknown', error: 'unavailable' },
    })
    const remote = github({
      pullRequests: { openCount: 1, reviewRequestedCount: 1, items: [] },
      ci: { status: 'failing', conclusion: 'failure', workflowName: 'CI', updatedAt: '2026-09-08T11:00:00Z' },
    })
    const first = evaluateProjectHealth(project, remote, { evaluatedAt })
    const second = evaluateProjectHealth(project, remote, { evaluatedAt })
    expect(first.issues.map(({ code }) => code)).toEqual([
      'git_conflict',
      'github_ci_failing',
      'github_review_requested',
      'local_tracking_behind',
      'runtime_unknown',
    ])
    expect(second.issues).toEqual(first.issues)
    expect(first.primaryReason).toBe(first.issues[0]?.reason)
  })

  it('keeps a dirty-only working tree healthy because Changes already carries that information', () => {
    const project = local({
      git: { ...local().git, workingTree: { clean: false, staged: 1, modified: 2, untracked: 0, conflicted: 0 } },
    })
    const result = evaluateProjectHealth(project, github(), { evaluatedAt })
    expect(result.status).toBe('healthy')
    expect(result.issues).toEqual([])
    expect(result.primaryReason).toBe('No actionable issues detected.')
  })

  it('keeps dirty metadata as a supporting LOW issue beside failing CI', () => {
    const project = local({
      git: { ...local().git, workingTree: { clean: false, staged: 0, modified: 1, untracked: 0, conflicted: 0 } },
    })
    const remote = github({
      ci: { status: 'failing', conclusion: 'failure', workflowName: 'CI', updatedAt: '2026-09-08T11:00:00Z' },
    })
    const result = evaluateProjectHealth(project, remote, { evaluatedAt })
    expect(result.status).toBe('attention')
    expect(result.issues.map(({ code }) => code)).toEqual(['github_ci_failing', 'working_tree_dirty'])
  })

  it('keeps conflict primary without duplicating it as a dirty issue', () => {
    const project = local({
      git: { ...local().git, workingTree: { clean: false, staged: 1, modified: 0, untracked: 0, conflicted: 1 } },
    })
    const result = evaluateProjectHealth(project, github(), { evaluatedAt })
    expect(result.status).toBe('attention')
    expect(result.issues.map(({ code }) => code)).toEqual(['git_conflict'])
  })

  const neutralCases = [
    ['runtime stopped', local(), github()],
    ['open PR only', local(), github({ pullRequests: { openCount: 3, reviewRequestedCount: 0, items: [] } })],
    ['CI none', local(), github({ ci: { status: 'none', conclusion: null, workflowName: null, updatedAt: null } })],
    ['GitHub unsupported', local({ git: { ...local().git, originUrl: null } }), github({ status: 'unsupported', authenticated: null, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null })],
    ['SHA mismatch', local(), github({ remote: { defaultBranchSha: 'different', updatedAt: '2026-09-08T11:00:00Z' } })],
  ] as const

  for (const [name, project, remote] of neutralCases) {
    it(`does not create an issue for ${name}`, () => {
      const result = evaluateProjectHealth(project, remote, { evaluatedAt })
      expect(result.issues).toEqual([])
      expect(result.status).toBe('healthy')
    })
  }

  it('keeps a local actionable issue when GitHub is unavailable', () => {
    const project = local({ git: { ...local().git, upstream: { name: 'origin/main', ahead: 0, behind: 2 } } })
    const remote = github({ status: 'timeout', authenticated: null, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null })
    const result = evaluateProjectHealth(project, remote, { evaluatedAt })
    expect(result.status).toBe('attention')
    expect(result.issues.map(({ code }) => code)).toEqual(['local_tracking_behind'])
    expect(result.coverage.find(({ source }) => source === 'github')?.status).toBe('unavailable')
  })

  it('evaluates a non-GitHub local repository as healthy', () => {
    const result = evaluateProjectHealth(local(), github({ status: 'unsupported', authenticated: null, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null }), { evaluatedAt })
    expect(result.status).toBe('healthy')
    expect(result.coverage.find(({ source }) => source === 'github')?.status).toBe('unsupported')
  })

  it('uses unknown for unavailable GitHub coverage without local issues', () => {
    const result = evaluateProjectHealth(local(), github({ status: 'unauthenticated', authenticated: false, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null }), { evaluatedAt })
    expect(result.status).toBe('unknown')
    expect(result.primaryReason).toContain('authentication')
  })

  it('marks stale GitHub coverage with an explicit threshold', () => {
    const result = evaluateProjectHealth(local(), github({ fetchedAt: '2026-09-08T11:57:00Z' }), {
      evaluatedAt,
      githubStaleAfterMs: 120_000,
    })
    expect(result.status).toBe('unknown')
    expect(result.coverage.find(({ source }) => source === 'github')?.status).toBe('stale')
  })

  it('marks incomplete CI coverage as partial', () => {
    const result = evaluateProjectHealth(local(), github({ ci: { status: 'unknown', conclusion: null, workflowName: null, updatedAt: null } }), { evaluatedAt })
    expect(result.status).toBe('unknown')
    expect(result.coverage.find(({ source }) => source === 'github')?.status).toBe('partial')
  })
})
