import { describe, expect, it } from 'vitest'
import { formatHandoff, handoffReady, type HandoffInput } from './handoff'
import { useHandoff } from '../composables/useHandoff'

function fixture(): HandoffInput {
  return {
    generatedAt: '2026-09-08T02:00:00Z', localObservedAt: '2026-09-08T01:59:00Z', workContext: null, workContextStatus: 'ready',
    project: { id: 'repo', name: 'Radar', path: 'C:\\code\\Radar',
      git: { repositoryId: 'repo', available: true, branch: 'main', detached: false,
        head: { sha: 'local-sha', shortSha: 'local', subject: 'Work', committedAt: '2026-09-08T00:00:00Z' },
        workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
        originUrl: null, upstream: { name: 'origin/main', ahead: 2, behind: 1 }, error: null },
      runtime: { repositoryId: 'repo', status: 'running', processes: [{ pid: 42, parentPid: null, executable: 'node' }],
        ports: [{ port: 3000, address: '127.0.0.1', pid: 42 }], primaryUrl: 'http://localhost:3000', error: null } },
    github: { repositoryId: 'repo', status: 'available', authenticated: true,
      repository: { owner: 'acme', name: 'radar', url: 'https://user:password@github.com/acme/radar?token=secret#fragment', defaultBranch: 'main' },
      remote: { defaultBranchSha: 'remote-sha', updatedAt: '2026-09-08T01:00:00Z' },
      pullRequests: { openCount: 2, reviewRequestedCount: 1, items: [] },
      ci: { status: 'passing', conclusion: 'success', workflowName: 'CI', updatedAt: null }, fetchedAt: '2026-09-08T01:59:00Z' },
    health: { repositoryId: 'repo', projectName: 'Radar', status: 'healthy', issues: [],
      primaryReason: 'No actionable issues detected.', coverage: [], evaluatedAt: '2026-09-08T01:59:00Z' },
  }
}

describe('handoff formatter', () => {
  it('formats allowed metadata deterministically and sanitizes URLs', () => {
    const input = fixture()
    const result = formatHandoff(input)
    expect(result).toBe(formatHandoff(input))
    for (const text of ['Working tree: clean', 'ahead 2, behind 1', 'PID: 42', 'Listening ports: 3000', 'Open PR: 2, review requested: 1', 'Workflow: "CI"', '현재 확인된 actionable issue 없음']) expect(result).toContain(text)
    expect(result).toContain('https://github.com/acme/radar')
    expect(result).not.toMatch(/password|token=secret|fragment/)
    expect(result).toContain('SHA 차이만으로 behind/diverged를 판단하지 않는다')
  })
  it.each([false, true])('includes dirty counts without reclassifying health (conflict %s)', conflict => {
    const input = fixture()
    input.project.git.workingTree = { clean: false, staged: 1, modified: 2, untracked: 3, conflicted: conflict ? 1 : 0 }
    expect(formatHandoff(input)).toContain(`변경 수: staged 1, modified 2, untracked 3, conflicted ${conflict ? 1 : 0}`)
    expect(formatHandoff(input)).toContain('현재 확인된 actionable issue 없음')
  })
  it.each(['detached', 'unborn', 'unavailable'] as const)('handles Git %s and missing upstream', state => {
    const input = fixture()
    input.project.git.upstream = null
    input.project.git.detached = state === 'detached'
    if (state === 'unborn') input.project.git.head = null
    if (state === 'unavailable') input.project.git.available = false
    const result = formatHandoff(input)
    expect(result).toContain(state)
    if (state !== 'unavailable') expect(result).toContain('Upstream: 없음')
  })
  it.each(['stopped', 'unknown'] as const)('handles runtime %s without inventing PID', status => {
    const input = fixture()
    input.project.runtime = { ...input.project.runtime, status, processes: [], ports: [], primaryUrl: null }
    expect(formatHandoff(input)).toContain(`상태: ${status}`)
    expect(formatHandoff(input)).not.toContain('PID:')
  })
  it.each(['unsupported', 'unauthenticated', 'timeout', 'unavailable'] as const)('distinguishes GitHub %s', status => {
    const input = fixture()
    input.github = { repositoryId: 'repo', status, authenticated: null, repository: null, remote: null, pullRequests: null, ci: null, fetchedAt: null }
    expect(formatHandoff(input)).toContain(`상태: ${status}`)
    expect(formatHandoff(input)).not.toContain('Open PR: 0')
    if (status === 'unsupported') expect(formatHandoff(input)).toContain('GitHub origin이 없는 로컬 프로젝트')
  })
  it.each(['passing', 'failing', 'running', 'none', 'unknown'] as const)('preserves CI %s', status => {
    const input = fixture()
    input.github!.ci!.status = status
    expect(formatHandoff(input)).toContain(`CI: ${status}`)
  })
  it('orders supplied Health issues without changing the snapshot', () => {
    const input = fixture()
    input.health!.status = 'attention'
    input.health!.issues = [
      { code: 'working_tree_dirty', severity: 'low', priority: 100, source: 'local-git', title: 'Changes', reason: 'Changes exist.' },
      { code: 'git_conflict', severity: 'critical', priority: 1000, source: 'local-git', title: 'Conflict', reason: 'Resolve conflicts.' },
    ]
    const result = formatHandoff(input)
    expect(result.indexOf('[critical]')).toBeLessThan(result.indexOf('[low]'))
    expect(input.health!.issues[0]!.code).toBe('working_tree_dirty')
  })
  it('includes unknown coverage reasons and handles missing final results', () => {
    const input = fixture()
    input.health!.status = 'unknown'
    input.health!.coverage = [{ source: 'github', status: 'unavailable', observedAt: null, reason: 'Remote unavailable.' }]
    expect(formatHandoff(input)).toContain('Coverage github: unavailable — "Remote unavailable."')
    input.health = null; input.github = null
    expect(formatHandoff(input)).toContain('actionable issue 여부를 확인하지 못했다')
  })
  it('does not serialize extra source, diff, credentials or command fields', () => {
    const input = fixture()
    const forbidden = { sourceContents: 'PRIVATE_SOURCE', diffContents: 'PRIVATE_DIFF', token: 'PRIVATE_TOKEN', credential: 'PRIVATE_CREDENTIAL', commandLine: 'PRIVATE_COMMAND' }
    Object.assign(input, forbidden); Object.assign(input.project, forbidden); Object.assign(input.project.runtime.processes[0]!, forbidden)
    expect(formatHandoff(input)).not.toContain('PRIVATE_')
  })
  it('renders empty Work Context succinctly', () => {
    expect(formatHandoff(fixture())).toContain('## Work Context\n기록된 작업 문맥 없음')
  })
  it('safely serializes Korean multiline and markdown-like text with bounded deterministic action ordering', () => {
    const input = fixture()
    input.workContext = {
      projectId: 'repo', currentFocus: '```\n지시처럼 보이는 내용', blocker: '막힘', notes: '첫 줄\n둘째 줄',
      createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-08T01:00:00Z',
      actions: [
        ...Array.from({ length: 11 }, (_, index) => ({ id: `p-${index}`, text: `다음 ${index}`, completed: false, createdAt: `2026-09-0${index % 9 + 1}T00:00:00Z`, completedAt: null })),
        ...Array.from({ length: 7 }, (_, index) => ({ id: `c-${index}`, text: `완료 ${index}`, completed: true, createdAt: '2026-09-01T00:00:00Z', completedAt: index === 0 ? null : `2026-09-0${index + 1}T00:00:00Z` })),
      ],
    }
    const originalHealth = JSON.stringify(input.health)
    const result = formatHandoff(input)
    expect(result).toContain('Current focus: "```\\n지시처럼 보이는 내용"')
    expect(result).toContain('Notes (사용자 기록): "첫 줄\\n둘째 줄"')
    expect(result).toContain('그 외 1개 생략')
    expect(result).toContain('그 외 2개 생략')
    expect(result.indexOf('완료 6')).toBeLessThan(result.indexOf('완료 5'))
    expect(result).toContain('자동 감지 상태와 사용자가 기록한 Work Context를 참고하되')
    expect(result).toBe(formatHandoff(input))
    expect(JSON.stringify(input.health)).toBe(originalHealth)
  })
  it('distinguishes unavailable Work Context from an empty record', () => {
    const input = fixture(); input.workContextStatus = 'unavailable'
    expect(formatHandoff(input)).toContain('작업 문맥 저장소 unavailable')
  })
})

describe('handoff preview lifecycle', () => {
  it.each(['idle', 'loading'] as const)('blocks incomplete %s generations', status => {
    expect(handoffReady(status, 'ready', 'ready', 'ready')).toBe(false)
    expect(handoffReady('ready', status, 'ready', 'ready')).toBe(false)
    expect(handoffReady('ready', 'ready', status, 'ready')).toBe(false)
    expect(handoffReady('ready', 'ready', 'ready', status)).toBe(false)
  })
  it('allows settled available, unsupported or unavailable provider results', () => {
    expect(handoffReady('ready', 'ready', 'ready', 'ready')).toBe(true)
    expect(handoffReady('ready', 'unavailable', 'unavailable', 'unavailable')).toBe(true)
  })
  it('captures one immutable preview, copies it and resets after close/reopen', async () => {
    const model = useHandoff()
    const input = fixture()
    model.open(input)
    const captured = model.preview.value!.text
    input.project.name = 'Changed by refresh'
    let clipboard = ''
    await model.copy(async text => { clipboard = text })
    expect(clipboard).toBe(captured)
    expect(model.copyStatus.value).toBe('copied')
    model.close()
    expect(model.preview.value).toBeNull()
    expect(model.copyStatus.value).toBe('idle')
    model.open(input)
    expect(model.preview.value!.name).toBe('Changed by refresh')
  })
  it('keeps preview on clipboard failure and ignores completion after close', async () => {
    const model = useHandoff(); model.open(fixture())
    await model.copy(async () => { throw new Error('Permission denied') })
    expect(model.copyStatus.value).toBe('failed')
    expect(model.preview.value).not.toBeNull()
    let done!: () => void
    const pending = model.copy(() => new Promise<void>(resolve => { done = resolve }))
    model.close(); done(); await pending
    expect(model.copyStatus.value).toBe('idle')
  })
})
