import { describe, expect, it } from 'vitest'
import type { GitHubSummary, ProjectHealthIssueCode, ProjectHealthSummary, ProjectOverview, WorkContext } from '@dev-radar/shared'
import { buildAttentionQueue } from './attention-queue'
import type { SeenStateChange } from './seen-state'

function project(id: string, input: {
  runtime?: ProjectOverview['runtime']['status']
  gitAvailable?: boolean
  conflicted?: number
  dirty?: boolean
  behind?: number
} = {}): ProjectOverview {
  const available = input.gitAvailable ?? true
  return {
    id, name: id.toUpperCase(), path: `C:\\${id}`,
    identity: { category: 'tool', stack: ['Nuxt', 'Vue'] },
    git: {
      repositoryId: id, available, branch: available ? 'main' : null, detached: false, head: null,
      workingTree: available ? {
        clean: !(input.dirty || input.conflicted), staged: 0, modified: input.dirty ? 1 : 0,
        untracked: 0, conflicted: input.conflicted ?? 0,
      } : null,
      originUrl: null,
      upstream: input.behind ? { name: 'origin/main', ahead: 0, behind: input.behind } : null,
      error: available ? null : 'unavailable',
    },
    runtime: { repositoryId: id, status: input.runtime ?? 'stopped', processes: [], ports: [], primaryUrl: null, error: null },
  }
}

function health(projectId: string, status: ProjectHealthSummary['status'], codes: ProjectHealthIssueCode[] = []): ProjectHealthSummary {
  return {
    repositoryId: projectId, projectName: projectId, status,
    issues: codes.map((code, index) => ({ code, severity: 'high', priority: index, source: code === 'runtime_unknown' ? 'runtime' : code.startsWith('github') ? 'github' : 'local-git', title: code, reason: code })),
    primaryReason: status === 'attention' ? 'Health에서 확인이 필요합니다.' : '', coverage: [], evaluatedAt: '2026-09-09T00:00:00Z',
  }
}

function github(projectId: string, input: { ci?: 'failing' | 'passing' | 'none', reviews?: number, open?: number } = {}): GitHubSummary {
  return {
    repositoryId: projectId, status: 'available', authenticated: true, repository: null, remote: null,
    pullRequests: { openCount: input.open ?? input.reviews ?? 0, reviewRequestedCount: input.reviews ?? 0, items: [] },
    ci: { status: input.ci ?? 'passing', conclusion: null, workflowName: null, updatedAt: null }, fetchedAt: '2026-09-09T00:00:00Z',
  }
}

function context(projectId: string, blocker: string | null): WorkContext {
  return { projectId, currentFocus: null, actions: [], blocker, notes: null, createdAt: '2026-09-09T00:00:00Z', updatedAt: '2026-09-09T00:00:00Z' }
}

function changes(projectId: string, count = 1): [string, SeenStateChange[]] {
  return [projectId, Array.from({ length: count }, (_, index) => ({ kind: 'head' as const, label: `change ${index}` }))]
}

function queue(
  projects: ProjectOverview[],
  healthItems: ProjectHealthSummary[] = [],
  githubItems: GitHubSummary[] = [],
  contexts: WorkContext[] = [],
  seenItems: Array<[string, SeenStateChange[]]> = [],
) {
  return buildAttentionQueue(projects, new Map(healthItems.map(item => [item.repositoryId, item])),
    new Map(githubItems.map(item => [item.repositoryId, item])), new Map(contexts.map(item => [item.projectId, item])), new Map(seenItems))
}

describe('actionable attention queue', () => {
  it('stays empty without an actionable signal', () => {
    expect(queue([project('clean')], [health('clean', 'healthy')])).toEqual([])
  })

  it.each([
    ['Git conflict', project('p', { conflicted: 2 }), [], [], 'Git 충돌 2개'],
    ['GitHub CI failing', project('p'), [], [github('p', { ci: 'failing' })], 'GitHub CI 실패'],
    ['review requested', project('p'), [], [github('p', { reviews: 2 })], 'Review 요청 2개'],
    ['tracking behind', project('p', { behind: 3 }), [], [], '로컬 branch가 3 commit 뒤처짐'],
    ['Git unavailable', project('p', { gitAvailable: false }), [], [], '로컬 Git 확인 불가'],
    ['runtime unknown', project('p', { runtime: 'unknown' }), [], [], 'Runtime 확인 불가'],
  ])('queues automatic signal: %s', (_name, inputProject, healthItems, githubItems, label) => {
    const result = queue([inputProject as ProjectOverview], healthItems as ProjectHealthSummary[], githubItems as GitHubSummary[])
    expect(result[0]?.tier).toBe('automatic')
    expect(result[0]?.primaryReason.label).toBe(label)
  })

  it('queues a generic Health attention when no more specific issue is available', () => {
    const result = queue([project('p')], [health('p', 'attention')])
    expect(result[0]?.primaryReason).toMatchObject({ key: 'health-attention', source: 'automatic' })
  })

  it('queues Seen changes below automatic signals and keeps the count', () => {
    const result = queue([project('seen'), project('automatic', { behind: 1 })], [], [], [], [changes('seen', 3)])
    expect(result.map(item => item.projectId)).toEqual(['automatic', 'seen'])
    expect(result[1]).toMatchObject({ tier: 'seen', seenChangeCount: 3 })
  })

  it('queues a user blocker below Seen changes and marks it as user-authored', () => {
    const result = queue([project('blocked'), project('seen')], [], [], [context('blocked', '승인 대기')], [changes('seen')])
    expect(result.map(item => item.projectId)).toEqual(['seen', 'blocked'])
    expect(result[1]?.primaryReason).toEqual({ key: 'user-blocker', label: '승인 대기', source: 'user' })
  })

  it('does not queue blank or null blockers', () => {
    expect(queue([project('a'), project('b')], [], [], [context('a', null), context('b', '   ')])).toEqual([])
  })

  it('deduplicates a signal reported by raw metadata and Health', () => {
    const result = queue([project('p', { conflicted: 1 })], [health('p', 'attention', ['git_conflict'])])
    expect([result[0]?.primaryReason, ...result[0]!.additionalReasons].filter(reason => reason.key === 'git-conflict')).toHaveLength(1)
  })

  it('uses the most important automatic reason and includes at most two more reasons', () => {
    const input = project('p', { conflicted: 1, behind: 2, runtime: 'unknown' })
    const result = queue([input], [], [github('p', { ci: 'failing', reviews: 2 })], [context('p', '결정 필요')], [changes('p', 2)])
    expect(result[0]?.primaryReason.key).toBe('git-conflict')
    expect(result[0]?.additionalReasons.map(reason => reason.key)).toEqual(['ci-failing', 'user-blocker'])
  })

  it('keeps deterministic input order for projects in the same tier', () => {
    const result = queue([project('z'), project('a')], [], [], [], [changes('z'), changes('a')])
    expect(result.map(item => item.projectId)).toEqual(['z', 'a'])
  })

  it.each([
    ['runtime running', project('p', { runtime: 'running' }), [], []],
    ['runtime stopped', project('p'), [], []],
    ['dirty working tree', project('p', { dirty: true }), [health('p', 'attention', ['working_tree_dirty'])], []],
    ['open PR without review request', project('p'), [], [github('p', { open: 2, reviews: 0 })]],
    ['CI none', project('p'), [], [github('p', { ci: 'none' })]],
  ])('does not queue excluded signal by itself: %s', (_name, inputProject, healthItems, githubItems) => {
    expect(queue([inputProject as ProjectOverview], healthItems as ProjectHealthSummary[], githubItems as GitHubSummary[])).toEqual([])
  })

  it('ignores unsupported GitHub, Work Context tasks, recent commits and a local/remote SHA mismatch', () => {
    const input = project('p')
    input.git.head = { sha: 'local', shortSha: 'local', subject: 'recent commit', committedAt: '2026-09-09T00:00:00Z' }
    const githubInput = github('p')
    githubInput.status = 'unsupported'
    githubInput.repository = { owner: 'owner', name: 'p', url: 'https://example.test/p', defaultBranch: 'main' }
    githubInput.remote = { defaultBranchSha: 'remote', updatedAt: '2026-09-09T00:00:00Z' }
    const workContext = context('p', null)
    workContext.currentFocus = '현재 작업'
    workContext.actions = [{ id: 'a', text: '다음 작업', completed: false, createdAt: '2026-09-09T00:00:00Z', completedAt: null }]
    expect(queue([input], [health('p', 'healthy')], [githubInput], [workContext])).toEqual([])
  })

  it('preserves project identity and runtime metadata for compact display', () => {
    const result = queue([project('p', { behind: 1, runtime: 'running' })])
    expect(result[0]).toMatchObject({ projectName: 'P', category: 'tool', stack: ['Nuxt', 'Vue'], runtimeStatus: 'running' })
  })
})
