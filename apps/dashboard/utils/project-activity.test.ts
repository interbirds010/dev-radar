import { describe, expect, it } from 'vitest'
import type { GitHeadSummary, GitHubSummary, ProjectHealthSummary, ProjectOverview, SeenStateSnapshot } from '@dev-radar/shared'
import { buildProjectActivity, buildProjectPulse } from './project-activity'

function project(overrides: Partial<ProjectOverview> = {}): ProjectOverview {
  return {
    id: 'repo', name: 'Radar', path: 'C:\\code\\radar',
    git: {
      repositoryId: 'repo', available: true, branch: 'main', detached: false,
      head: null, workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
      originUrl: null, upstream: { name: 'origin/main', ahead: 0, behind: 0 }, error: null,
    },
    runtime: { repositoryId: 'repo', status: 'stopped', processes: [], ports: [], primaryUrl: null, error: null },
    ...overrides,
  }
}

function health(status: ProjectHealthSummary['status']): ProjectHealthSummary {
  return { repositoryId: 'repo', projectName: 'Radar', status, issues: [], primaryReason: '', coverage: [], evaluatedAt: '2026-09-09T12:00:00Z' }
}

const seen: SeenStateSnapshot = {
  projectId: 'repo', seenAt: '2026-09-09T10:00:00Z', headSha: 'a', branch: 'main', workingTreeClean: true,
  changedFileCount: 0, runtimeStatus: 'stopped', healthStatus: 'healthy', githubStatus: 'available', ciStatus: 'passing',
  reviewRequestedCount: 0, ahead: 0, behind: 0,
}

const commits: GitHeadSummary[] = [
  { sha: 'old', shortSha: 'old', subject: 'Old commit', committedAt: '2026-09-09T09:00:00Z' },
  { sha: 'new', shortSha: 'new', subject: 'New commit', committedAt: '2026-09-09T12:00:00Z' },
]

const github: GitHubSummary = {
  repositoryId: 'repo', status: 'available', authenticated: true,
  repository: { owner: 'team', name: 'radar', url: 'https://github.com/team/radar', defaultBranch: 'main' },
  remote: { defaultBranchSha: 'remote', updatedAt: '2026-09-09T08:00:00Z' },
  pullRequests: { openCount: 2, reviewRequestedCount: 1, items: [{
    number: 7, title: 'Review this', authorLogin: 'dev', headBranch: 'feature', baseBranch: 'main', draft: false,
    reviewRequested: true, updatedAt: '2026-09-09T11:00:00Z', url: 'https://github.com/team/radar/pull/7',
  }] },
  ci: { status: 'failing', conclusion: 'failure', workflowName: 'CI', updatedAt: '2026-09-09T11:30:00Z' },
  fetchedAt: '2026-09-09T12:01:00Z',
}

describe('project activity and pulse', () => {
  it('derives a current pulse from snapshot data', () => {
    const dirty = project({
      git: { ...project().git, workingTree: { clean: false, staged: 1, modified: 2, untracked: 0, conflicted: 0 }, upstream: { name: 'origin/main', ahead: 2, behind: 0 } },
      runtime: { ...project().runtime, status: 'running' },
    })
    expect(buildProjectPulse(dirty, health('healthy'), seen).map(({ kind, value }) => [kind, value])).toEqual([
      ['changes', '파일 3개'], ['git-sync', 'ahead 2 · behind 0'], ['runtime', '실행 중'], ['health', '정상'], ['seen', seen.seenAt],
    ])
  })

  it('orders only timestamped activity newest first', () => {
    expect(buildProjectActivity({ commits, github, seen }).map(item => item.category)).toEqual([
      'git_commit', 'github_ci', 'github_review', 'seen', 'git_commit',
    ])
  })

  it('does not fabricate timeline timestamps for dirty, runtime, sync, or health snapshots', () => {
    const pulse = buildProjectPulse(project({ runtime: { ...project().runtime, status: 'running' } }), health('attention'), null)
    expect(pulse.every(item => !('occurredAt' in item))).toBe(true)
    expect(buildProjectActivity({})).toEqual([])
  })

  it('keeps activity descriptive rather than actionable', () => {
    const activity = buildProjectActivity({ github })
    expect(activity.every(item => !('priority' in item) && !('action' in item) && !('health' in item))).toBe(true)
  })

  it('keeps dirty and runtime states independent from the supplied health result', () => {
    const dirtyRunning = project({
      git: { ...project().git, workingTree: { clean: false, staged: 0, modified: 1, untracked: 0, conflicted: 0 } },
      runtime: { ...project().runtime, status: 'running' },
    })
    const pulse = buildProjectPulse(dirtyRunning, health('healthy'), null)
    expect(pulse.find(item => item.kind === 'health')?.value).toBe('정상')
  })

  it('handles a non-GitHub repository without affecting local pulse', () => {
    const unsupported = { ...github, status: 'unsupported' as const, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null }
    expect(buildProjectActivity({ github: unsupported })).toEqual([])
    expect(buildProjectPulse(project(), health('healthy'), null)[0]?.value).toBe('변경 없음')
  })

  it('handles no Seen baseline and empty activity', () => {
    expect(buildProjectPulse(project(), null, null).at(-1)).toMatchObject({ kind: 'seen', value: '첫 확인 전', tone: 'unknown' })
    expect(buildProjectActivity({ commits: [], github: null, seen: null })).toEqual([])
  })

  it('drops invalid source timestamps instead of substituting the current time', () => {
    expect(buildProjectActivity({ commits: [{ ...commits[0]!, committedAt: 'not-a-date' }] })).toEqual([])
  })

  it('uses a bounded timeline', () => {
    expect(buildProjectActivity({ commits, github, seen, limit: 2 })).toHaveLength(2)
    expect(buildProjectActivity({ commits, limit: -1 })).toEqual([])
  })

  it('does not expose paths, source, diffs, credentials, process commands, or stderr', () => {
    const unsafeProject = project({
      path: 'C:\\secret\\.env',
      runtime: { ...project().runtime, processes: [{ pid: 1, parentPid: null, executable: 'node --token secret' }] },
    })
    const serialized = JSON.stringify({ pulse: buildProjectPulse(unsafeProject, health('healthy'), seen), activity: buildProjectActivity({ github, commits, seen }) })
    for (const forbidden of ['C:\\\\secret', '.env', '--token', 'source', 'diff', 'stderr']) expect(serialized).not.toContain(forbidden)
  })
})
