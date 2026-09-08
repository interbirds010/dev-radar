import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handoffReady } from '../utils/handoff'
import type { ProjectLoadStatus } from './projects'
import type {
  GitHubOverviewResponse,
  ProjectHealthOverviewResponse,
  ProjectOverviewResponse,
} from '@dev-radar/shared'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const discovery = (scanRoot: string): ProjectOverviewResponse => ({
  scanRoot,
  projects: [],
  warnings: [],
  durationMs: 1,
  cached: false,
  gitDurationMs: 1,
  gitCached: false,
  runtimeDurationMs: 1,
  processSnapshotDurationMs: 1,
  portSnapshotDurationMs: 1,
  runtimeCached: false,
})

const github = (durationMs: number): GitHubOverviewResponse => ({ projects: [], durationMs, cached: false })
const health = (evaluatedAt: string): ProjectHealthOverviewResponse => ({ projects: [], evaluatedAt, durationMs: 1 })

describe('projects store sequencing', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('ref', <T>(value: T) => ({ value }))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://agent.test' } }))
    vi.stubGlobal('defineStore', (_id: string, setup: () => unknown) => () => setup())
  })

  it('clears stale health and ignores an older overlapping refresh', async () => {
    const firstProjects = deferred<ProjectOverviewResponse>()
    const secondProjects = deferred<ProjectOverviewResponse>()
    const firstGitHub = deferred<GitHubOverviewResponse>()
    const secondGitHub = deferred<GitHubOverviewResponse>()
    const secondHealth = deferred<ProjectHealthOverviewResponse>()
    const projectRequests = [firstProjects, secondProjects]
    const githubRequests = [firstGitHub, secondGitHub]
    const fetchMock = vi.fn((path: string) => {
      if (path === '/projects') return projectRequests.shift()!.promise
      if (path === '/github-overview') return githubRequests.shift()!.promise
      if (path === '/project-health') return secondHealth.promise
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('$fetch', fetchMock)
    const { useProjectsStore } = await import('./projects')
    const store = useProjectsStore() as unknown as {
      discovery: { value: ProjectOverviewResponse | null }
      githubOverview: { value: GitHubOverviewResponse | null }
      healthOverview: { value: ProjectHealthOverviewResponse | null }
      status: { value: ProjectLoadStatus }
      githubStatus: { value: ProjectLoadStatus }
      healthStatus: { value: ProjectLoadStatus }
      loadProjects: (force?: boolean) => Promise<void>
    }
    const canHandoff = () => handoffReady(store.status.value, store.githubStatus.value, store.healthStatus.value, 'ready')

    const firstLoad = store.loadProjects(true)
    expect(canHandoff()).toBe(false)
    firstProjects.resolve(discovery('first'))
    await firstLoad
    expect(store.healthOverview.value).toBeNull()
    expect(store.healthStatus.value).toBe('loading')
    expect(canHandoff()).toBe(false)

    const secondLoad = store.loadProjects(true)
    secondProjects.resolve(discovery('second'))
    await secondLoad
    expect(canHandoff()).toBe(false)
    secondGitHub.resolve(github(2))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/project-health', expect.anything()))
    secondHealth.resolve(health('2026-09-08T02:00:00Z'))
    await vi.waitFor(() => expect(store.healthStatus.value).toBe('ready'))
    expect(canHandoff()).toBe(true)

    firstGitHub.resolve(github(1))
    await Promise.resolve()
    expect(store.discovery.value?.scanRoot).toBe('second')
    expect(store.githubOverview.value?.durationMs).toBe(2)
    expect(store.healthOverview.value?.evaluatedAt).toBe('2026-09-08T02:00:00Z')
    expect(canHandoff()).toBe(true)
    expect(fetchMock.mock.calls.filter(([path]) => path === '/project-health')).toHaveLength(1)
  })
})
