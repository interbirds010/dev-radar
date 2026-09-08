import { describe, expect, it } from 'vitest'
import type { ProjectOverview } from '@dev-radar/shared'
import {
  hasWorkingTreeChanges,
  needsAttention,
  selectProjects,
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

describe('project overview', () => {
  it('summarizes actionable workspace signals', () => {
    expect(summarizeProjects([running, dirty, behind])).toEqual({
      total: 3,
      running: 1,
      changes: 1,
      attention: 1,
      listeningPorts: 1,
    })
  })

  it('identifies changes and attention independently', () => {
    expect(hasWorkingTreeChanges(dirty)).toBe(true)
    expect(needsAttention(dirty)).toBe(false)
    expect(needsAttention(behind)).toBe(true)
  })

  it('searches metadata and applies status filters', () => {
    const projects = [running, dirty, behind]
    expect(selectProjects(projects, { search: 'feature/auth' })).toEqual([dirty])
    expect(selectProjects(projects, { search: 'github.com/example' })).toEqual([dirty])
    expect(selectProjects(projects, { filter: 'running' })).toEqual([running])
    expect(selectProjects(projects, { filter: 'changes' })).toEqual([dirty])
    expect(selectProjects(projects, { filter: 'attention' })).toEqual([behind])
  })

  it('supports attention, name, and recent sorting', () => {
    const projects = [running, behind, dirty]
    expect(selectProjects(projects).map(({ id }) => id)).toEqual(['behind', 'dirty', 'running'])
    expect(selectProjects(projects, { sort: 'name' }).map(({ id }) => id)).toEqual(['dirty', 'running', 'behind'])
    expect(selectProjects(projects, { sort: 'recent' }).map(({ id }) => id)).toEqual(['behind', 'dirty', 'running'])
  })
})
