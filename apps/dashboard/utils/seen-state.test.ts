import { describe, expect, it } from 'vitest'
import type { SeenStateInput, SeenStateSnapshot } from '@dev-radar/shared'
import { compareSeenState, createSeenStateSession } from './seen-state'

const current = (overrides: Partial<SeenStateInput> = {}): SeenStateInput => ({
  headSha: 'a', branch: 'main', workingTreeClean: true, changedFileCount: 0,
  runtimeStatus: 'stopped', healthStatus: 'healthy', githubStatus: 'available',
  ciStatus: 'passing', reviewRequestedCount: 0, ahead: 0, behind: 0, ...overrides,
})
const baseline = (overrides: Partial<SeenStateSnapshot> = {}): SeenStateSnapshot => ({
  projectId: 'repo', seenAt: '2026-09-09T00:00:00Z', ...current(), ...overrides,
})

describe('seen state comparison', () => {
  it('has no changes without a baseline or when HEAD and metadata are unchanged', () => {
    expect(compareSeenState(null, current())).toEqual([])
    expect(compareSeenState(baseline(), current())).toEqual([])
  })

  it.each([
    [{ headSha: 'b' }, 'head', 'HEAD 변경됨'],
    [{ branch: 'feature/detail' }, 'branch', 'branch main → feature/detail'],
    [{ workingTreeClean: false }, 'working-tree', 'clean → dirty'],
    [{ changedFileCount: 5 }, 'file-count', '변경 파일 0 → 5'],
    [{ runtimeStatus: 'running' }, 'runtime', 'Runtime 중지됨 → 실행 중'],
    [{ healthStatus: 'attention' }, 'health', 'Health 정상 → 확인 필요'],
    [{ ciStatus: 'failing' }, 'ci', 'CI 통과 → 실패'],
    [{ reviewRequestedCount: 1 }, 'review', 'Review 요청 0 → 1'],
  ] as const)('detects a metadata transition', (overrides, kind, label) => {
    expect(compareSeenState(baseline(), current(overrides))[0]).toEqual({ kind, label })
  })

  it('detects reverse clean, runtime and health transitions', () => {
    const before = baseline({ workingTreeClean: false, changedFileCount: 5, runtimeStatus: 'running', healthStatus: 'attention' })
    expect(compareSeenState(before, current()).map(change => change.label)).toEqual([
      'dirty → clean', '변경 파일 5 → 0', 'Runtime 실행 중 → 중지됨', 'Health 확인 필요 → 정상',
    ])
  })

  it('handles unavailable partial metadata without inventing changes', () => {
    expect(compareSeenState(baseline(), current({ headSha: null, branch: null, workingTreeClean: null, changedFileCount: null }))).toEqual([])
    expect(compareSeenState(baseline({ githubStatus: 'unsupported', ciStatus: null, reviewRequestedCount: null }),
      current({ githubStatus: 'unavailable', ciStatus: null, reviewRequestedCount: null }))).toEqual([
      { kind: 'github', label: 'GitHub 미지원 → 확인 불가' },
    ])
  })

  it('freezes the open comparison so a later baseline update cannot erase it', () => {
    const original = baseline()
    const session = createSeenStateSession(original, current({ headSha: 'b' }))
    original.headSha = 'b'
    expect(session.changes).toEqual([{ kind: 'head', label: 'HEAD 변경됨' }])
    expect(session.baseline?.headSha).toBe('a')
  })
})
