import { describe, expect, it } from 'vitest'
import type { ProjectOverview } from '@dev-radar/shared'
import { deriveActivitySignal, selectRecentDevelopmentActivity } from './project-activity-signal'

const now = new Date('2026-09-10T12:00:00Z')

function project(input: {
  id?: string
  name?: string
  committedAt?: string | null
  dirty?: number
  ahead?: number
  running?: boolean
  ports?: number
  gitAvailable?: boolean
  treeAvailable?: boolean
} = {}): ProjectOverview {
  const id = input.id ?? 'repo'
  const dirty = input.dirty ?? 0
  return {
    id, name: input.name ?? id, path: `C:\\code\\${id}`,
    git: {
      repositoryId: id, available: input.gitAvailable ?? true, branch: 'main', detached: false,
      head: input.committedAt === null ? null : {
        sha: `${id}-sha`, shortSha: id.slice(0, 7), subject: 'Commit metadata',
        committedAt: input.committedAt ?? '2026-09-10T11:30:00Z',
      },
      workingTree: input.treeAvailable === false ? null : {
        clean: dirty === 0, staged: 0, modified: dirty, untracked: 0, conflicted: 0,
      },
      originUrl: null, upstream: { name: 'origin/main', ahead: input.ahead ?? 0, behind: 0 }, error: null,
    },
    runtime: {
      repositoryId: id, status: input.running ? 'running' : 'stopped', processes: [],
      ports: Array.from({ length: input.ports ?? 0 }, (_, index) => ({ port: 3000 + index, address: '127.0.0.1', pid: index + 1 })),
      primaryUrl: null, error: null,
    },
  }
}

describe('recent development activity signal', () => {
  it('classifies a recent commit plus dirty tree as high activity', () => {
    const signal = deriveActivitySignal(project({ dirty: 4 }), now)
    expect(signal.level).toBe('active')
    expect(signal.reasons.map(reason => reason.label)).toEqual(['30분 전 commit', '현재 변경 파일 4개'])
  })

  it('classifies a recent commit alone as recent activity', () => {
    expect(deriveActivitySignal(project(), now)).toMatchObject({ level: 'recent', score: 3 })
  })

  it('classifies an old clean stopped project as quiet', () => {
    const signal = deriveActivitySignal(project({ committedAt: '2026-08-20T12:00:00Z' }), now)
    expect(signal.level).toBe('quiet')
    expect(signal.reasons[0]?.label).toBe('마지막 commit 21일 전')
  })

  it('does not overstate runtime-only activity', () => {
    expect(deriveActivitySignal(project({ committedAt: null, running: true }), now)).toMatchObject({ level: 'quiet', score: 1 })
  })

  it('classifies dirty state alone as current without claiming recency', () => {
    expect(deriveActivitySignal(project({ committedAt: null, dirty: 2 }), now)).toMatchObject({ level: 'current', lastActivityAt: null })
  })

  it('does not let dirty plus runtime manufacture recent activity', () => {
    expect(deriveActivitySignal(project({ committedAt: null, dirty: 2, running: true }), now)).toMatchObject({ level: 'current', score: 4, lastActivityAt: null })
  })

  it('classifies ahead alone as current without manufacturing a timestamp', () => {
    expect(deriveActivitySignal(project({ committedAt: null, ahead: 2 }), now)).toMatchObject({ level: 'current', score: 2, lastActivityAt: null })
  })

  it('treats localhost ports as an explanation rather than extra score', () => {
    const withoutPort = deriveActivitySignal(project({ committedAt: null, running: true }), now)
    const withPorts = deriveActivitySignal(project({ committedAt: null, running: true, ports: 2 }), now)
    expect(withPorts.score).toBe(withoutPort.score)
    expect(withPorts.reasons[0]?.label).toBe('runtime 실행 중 · port 2개')
  })

  it('does not accept Health or Attention as scoring inputs', () => {
    const input = Object.assign(project({ committedAt: null }), { health: { status: 'attention' }, attention: true })
    expect(deriveActivitySignal(input, now)).toMatchObject({ level: 'quiet', score: 0 })
  })

  it('does not accept review requests or CI failure as local activity inputs', () => {
    const input = Object.assign(project({ committedAt: null }), { github: { reviewRequestedCount: 8, ci: 'failing' } })
    expect(deriveActivitySignal(input, now)).toMatchObject({ level: 'quiet', score: 0 })
  })

  it('does not accept user-authored Work Context as a scoring input', () => {
    const input = Object.assign(project({ committedAt: null }), { workContext: { currentFocus: 'urgent' } })
    expect(deriveActivitySignal(input, now)).toMatchObject({ level: 'quiet', score: 0 })
  })

  it('keeps dirty state timestamp-free', () => {
    const signal = deriveActivitySignal(project({ committedAt: null, dirty: 2 }), now)
    expect(signal.lastActivityAt).toBeNull()
    expect(signal.reasons[0]?.label).toBe('현재 변경 파일 2개')
    expect(JSON.stringify(signal)).not.toContain('분 전 파일')
  })

  it('keeps all untimed evidence timestamp-free', () => {
    const signal = deriveActivitySignal(project({ committedAt: null, dirty: 2, ahead: 2, running: true }), now)
    expect(signal).toMatchObject({ level: 'current', lastActivityAt: null })
  })

  it('represents an old commit plus dirty state as current evidence with an honest old timestamp', () => {
    const committedAt = '2026-08-20T12:00:00Z'
    const signal = deriveActivitySignal(project({ committedAt, dirty: 2 }), now)
    expect(signal).toMatchObject({ level: 'current', lastActivityAt: committedAt })
    expect(signal.reasons.map(reason => reason.label)).toEqual(['마지막 commit 21일 전', '현재 변경 파일 2개'])
  })

  it.each([
    ['2026-09-10T11:30:00Z', 3, 'recent'],
    ['2026-09-10T02:00:00Z', 2, 'recent'],
    ['2026-09-07T12:00:00Z', 1, 'quiet'],
    ['2026-08-20T12:00:00Z', 0, 'quiet'],
  ] as const)('applies deterministic commit decay at %s', (committedAt, score, level) => {
    expect(deriveActivitySignal(project({ committedAt }), now)).toMatchObject({ score, level, lastActivityAt: committedAt })
  })

  it('uses ahead as current local evidence and runtime only as support', () => {
    expect(deriveActivitySignal(project({ committedAt: null, ahead: 2, running: true }), now)).toMatchObject({ level: 'current', score: 3, lastActivityAt: null })
  })

  it('returns unknown for unavailable Git coverage even if runtime is running', () => {
    expect(deriveActivitySignal(project({ committedAt: null, gitAvailable: false, treeAvailable: false, running: true }), now)).toEqual({
      projectId: 'repo', projectName: 'repo', level: 'unknown', score: 0,
      reasons: [{ kind: 'coverage', label: 'Git 활동 확인 불가' }], lastActivityAt: null,
    })
  })

  it('handles an unborn repository as known but quiet', () => {
    expect(deriveActivitySignal(project({ committedAt: null }), now)).toMatchObject({ level: 'quiet', score: 0, lastActivityAt: null })
  })

  it('works for a non-GitHub local repository because remote metadata is not required', () => {
    const localOnly = project({ committedAt: '2026-09-10T10:00:00Z' })
    localOnly.git.originUrl = null
    expect(deriveActivitySignal(localOnly, now)).toMatchObject({ level: 'recent', score: 2 })
  })

  it('returns the same result for the same input and injected now', () => {
    const input = project({ dirty: 2, ahead: 1, running: true })
    expect(deriveActivitySignal(input, now)).toEqual(deriveActivitySignal(input, new Date(now)))
  })

  it('ignores invalid commit timestamps instead of substituting now', () => {
    expect(deriveActivitySignal(project({ committedAt: 'invalid' }), now)).toMatchObject({ level: 'quiet', score: 0, lastActivityAt: null })
  })

  it('rejects a future commit timestamp instead of treating it as a commit just now', () => {
    const signal = deriveActivitySignal(project({ committedAt: '2026-09-10T12:00:01Z' }), now)
    expect(signal).toMatchObject({ level: 'quiet', score: 0, lastActivityAt: null })
    expect(JSON.stringify(signal)).not.toContain('방금 commit')
  })

  it('sorts deterministically by level, score, timestamp, then project name and respects the limit', () => {
    const selected = selectRecentDevelopmentActivity([
      project({ id: 'quiet', committedAt: '2026-08-20T12:00:00Z' }),
      project({ id: 'beta', committedAt: '2026-09-10T11:20:00Z', dirty: 1 }),
      project({ id: 'alpha', committedAt: '2026-09-10T11:40:00Z', dirty: 1 }),
      project({ id: 'unknown', committedAt: null, gitAvailable: false, treeAvailable: false }),
    ], now, 2)
    expect(selected.map(signal => signal.projectId)).toEqual(['alpha', 'beta'])
  })

  it('orders trustworthy timed activity before current untimed evidence and quiet projects', () => {
    const selected = selectRecentDevelopmentActivity([
      project({ id: 'quiet', committedAt: '2026-08-20T12:00:00Z' }),
      project({ id: 'current', committedAt: null, dirty: 1, running: true }),
      project({ id: 'recent', committedAt: '2026-09-10T02:00:00Z' }),
      project({ id: 'active', committedAt: '2026-09-10T11:30:00Z', dirty: 1 }),
    ], now)
    expect(selected.map(signal => signal.projectId)).toEqual(['active', 'recent', 'current', 'quiet'])
  })

  it('returns an empty section safely when all projects are unknown or the limit is zero', () => {
    const unknown = project({ committedAt: null, gitAvailable: false, treeAvailable: false })
    expect(selectRecentDevelopmentActivity([unknown], now)).toEqual([])
    expect(selectRecentDevelopmentActivity([project()], now, 0)).toEqual([])
  })

  it('limits reasons and never exposes path, filenames, source, diff, credentials, command lines, or stderr', () => {
    const unsafe = project({ dirty: 4, ahead: 2, running: true, ports: 2 })
    unsafe.path = 'C:\\secret\\.env'
    unsafe.git.workingTree!.files = [{ path: '.env', statuses: ['modified'] }]
    unsafe.runtime.processes = [{ pid: 1, parentPid: null, executable: 'node --token secret' }]
    const serialized = JSON.stringify(deriveActivitySignal(unsafe, now))
    expect(JSON.parse(serialized).reasons).toHaveLength(3)
    for (const value of ['.env', '--token', 'C:\\\\secret', 'source', 'diff', 'credential', 'stderr']) expect(serialized).not.toContain(value)
  })
})
