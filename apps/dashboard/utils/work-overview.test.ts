import { describe, expect, it } from 'vitest'
import type { ProjectHealthSummary, ProjectOverview, WorkContext } from '@dev-radar/shared'
import { buildPersonalWorkOverview } from './work-overview'

function project(id: string, runtimeStatus: ProjectOverview['runtime']['status'] = 'stopped'): ProjectOverview {
  return {
    id, name: id.toUpperCase(), path: `C:\\${id}`,
    git: { repositoryId: id, available: true, branch: 'main', detached: false, head: null, workingTree: null, originUrl: null, upstream: null, error: null },
    runtime: { repositoryId: id, status: runtimeStatus, processes: [], ports: [], primaryUrl: null, error: null },
  }
}

function context(projectId: string, input: Partial<WorkContext> = {}): WorkContext {
  return {
    projectId, currentFocus: null, actions: [], blocker: null, notes: null,
    createdAt: '2026-09-08T00:00:00Z', updatedAt: '2026-09-08T00:00:00Z', ...input,
  }
}

function health(projectId: string, status: ProjectHealthSummary['status']): ProjectHealthSummary {
  return { repositoryId: projectId, projectName: projectId, status, issues: [], primaryReason: '', coverage: [], evaluatedAt: '2026-09-08T00:00:00Z' }
}

describe('personal work overview', () => {
  it('stays empty when projects have no Work Context or attention state', () => {
    const result = buildPersonalWorkOverview([project('a')], [], new Map([['a', health('a', 'healthy')]]))
    expect(result).toEqual({ current: [], next: [], blocked: [], attention: [], completed: [] })
  })

  it('derives current, first pending action and user blocker in project and input order', () => {
    const result = buildPersonalWorkOverview(
      [project('a', 'running'), project('b')],
      [
        context('a', { currentFocus: '  Focus A  ', blocker: ' User blocker ', actions: [
          { id: 'done', text: 'Done', completed: true, createdAt: 'a', completedAt: '2026-09-08T01:00:00Z' },
          { id: 'next-1', text: ' First next ', completed: false, createdAt: 'b', completedAt: null },
          { id: 'next-2', text: 'Second next', completed: false, createdAt: 'c', completedAt: null },
        ] }),
        context('b', { currentFocus: 'Focus B' }),
      ],
      new Map(),
    )
    expect(result.current.map(item => [item.projectId, item.currentFocus, item.runtimeStatus])).toEqual([
      ['a', 'Focus A', 'running'], ['b', 'Focus B', 'stopped'],
    ])
    expect(result.next).toEqual([{ projectId: 'a', projectName: 'A', action: 'First next', remaining: 1 }])
    expect(result.blocked).toEqual([{ projectId: 'a', projectName: 'A', blocker: 'User blocker' }])
  })

  it('keeps user blockers separate from automatic Health attention', () => {
    const projects = [project('blocked'), project('attention'), project('healthy')]
    const result = buildPersonalWorkOverview(
      projects,
      [context('blocked', { blocker: 'Waiting for a decision' }), context('healthy', { blocker: 'User note' })],
      new Map([
        ['blocked', health('blocked', 'healthy')],
        ['attention', health('attention', 'attention')],
        ['healthy', health('healthy', 'healthy')],
      ]),
    )
    expect(result.blocked.map(item => item.projectId)).toEqual(['blocked', 'healthy'])
    expect(result.attention.map(item => item.projectId)).toEqual(['attention'])
  })

  it('merges completed actions by newest completion, excludes reopened actions and limits to five', () => {
    const actions = Array.from({ length: 7 }, (_, index) => ({
      id: String(index), text: `Action ${index}`, completed: index !== 6,
      createdAt: `2026-09-08T0${index}:00:00Z`, completedAt: index === 6 ? null : `2026-09-08T0${index}:00:00Z`,
    }))
    const result = buildPersonalWorkOverview([project('a')], [context('a', { actions })], new Map())
    expect(result.completed.map(item => item.action)).toEqual(['Action 5', 'Action 4', 'Action 3', 'Action 2', 'Action 1'])
    expect(result.completed).toHaveLength(5)
  })
})
