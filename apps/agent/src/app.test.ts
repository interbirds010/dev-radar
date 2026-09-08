import request from 'supertest'
import { describe, expect, it } from 'vitest'
import type { GitHubOverviewResponse, GitStatusSummary, ProjectDiscoveryResponse, RuntimeSummary } from '@dev-radar/shared'
import { createAgentApp } from './app.js'

const projectsResponse: ProjectDiscoveryResponse = {
  scanRoot: 'C:\\Users\\dev\\Documents',
  projects: [
    { id: 'repo_123', name: 'DevRadar', path: 'C:\\Users\\dev\\Documents\\DevRadar' },
  ],
  warnings: [],
  durationMs: 12.4,
  cached: false,
}

const gitStatus: GitStatusSummary = {
  repositoryId: 'repo_123',
  available: true,
  branch: 'main',
  detached: false,
  head: {
    sha: '1234567890abcdef',
    shortSha: '1234567',
    subject: 'Initial commit',
    committedAt: '2026-09-07T00:00:00Z',
  },
  workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
  originUrl: null,
  upstream: null,
  error: null,
}

const runtimeStatus: RuntimeSummary = {
  repositoryId: 'repo_123',
  status: 'running',
  processes: [{ pid: 123, parentPid: 100, executable: 'node.exe' }],
  ports: [{ port: 3001, address: '::1', pid: 123 }],
  primaryUrl: 'http://localhost:3001',
  error: null,
}

const runtimeBatch = {
  statuses: [runtimeStatus],
  durationMs: 8.4,
  processSnapshotDurationMs: 5.1,
  portSnapshotDurationMs: 7.2,
  cached: false,
}

const githubBatch: GitHubOverviewResponse = {
  projects: [{
    repositoryId: 'repo_123',
    status: 'unsupported',
    authenticated: null,
    repository: null,
    remote: null,
    pullRequests: null,
    ci: null,
    fetchedAt: null,
  }],
  durationMs: 2.1,
  cached: false,
}

describe('DevRadar agent', () => {
  it('returns its health metadata', async () => {
    const response = await request(createAgentApp().callback()).get('/health')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      ok: true,
      service: 'dev-radar-agent',
      version: '0.1.0',
    })
  })

  it('returns discovered projects', async () => {
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 4.2, cached: false }),
      },
      runtime: { inspectProjects: async () => runtimeBatch },
    }).callback()).get('/projects')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      ...projectsResponse,
      projects: [{ ...projectsResponse.projects[0], git: gitStatus, runtime: runtimeStatus }],
      gitDurationMs: 4.2,
      gitCached: false,
      runtimeDurationMs: 8.4,
      processSnapshotDurationMs: 5.1,
      portSnapshotDurationMs: 7.2,
      runtimeCached: false,
    })
  })

  it('bypasses Git and runtime caches on explicit refresh', async () => {
    let gitForceValue = false
    let runtimeForceValue = false
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async (_projects, options) => {
          gitForceValue = options?.force ?? false
          return { statuses: [gitStatus], durationMs: 1, cached: false }
        },
      },
      runtime: {
        inspectProjects: async (_projects, options) => {
          runtimeForceValue = options?.force ?? false
          return runtimeBatch
        },
      },
    }).callback()).get('/projects?refresh=1')

    expect(response.status).toBe(200)
    expect(gitForceValue).toBe(true)
    expect(runtimeForceValue).toBe(true)
  })

  it('returns GitHub metadata separately and forces only its remote cache', async () => {
    let githubForceValue = false
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 1, cached: true }),
      },
      github: {
        inspectProjects: async (_projects, _statuses, options) => {
          githubForceValue = options?.force ?? false
          return githubBatch
        },
      },
      runtime: { inspectProjects: async () => runtimeBatch },
    }).callback()).get('/github-overview?refresh=1')

    expect(response.status).toBe(200)
    expect(response.body).toEqual(githubBatch)
    expect(githubForceValue).toBe(true)
  })

  it('returns explainable project health from cached local and remote sources', async () => {
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 1, cached: true }),
      },
      github: { inspectProjects: async () => githubBatch },
      runtime: { inspectProjects: async () => runtimeBatch },
      now: () => new Date('2026-09-08T12:00:00Z'),
    }).callback()).get('/project-health')

    expect(response.status).toBe(200)
    expect(response.body.evaluatedAt).toBe('2026-09-08T12:00:00.000Z')
    expect(response.body.projects).toEqual([expect.objectContaining({
      repositoryId: 'repo_123',
      projectName: 'DevRadar',
      status: 'healthy',
      issues: [],
      primaryReason: 'No actionable issues detected.',
    })])
  })

  it('does not expose unknown routes', async () => {
    const response = await request(createAgentApp().callback()).get('/git-status')

    expect(response.status).toBe(404)
  })

  it('allows the dashboard origin without using a wildcard', async () => {
    const response = await request(createAgentApp().callback())
      .get('/health')
      .set('Origin', 'http://localhost:3000')

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000')
  })

  it('allows a loopback fallback port but rejects external origins', async () => {
    const app = createAgentApp().callback()
    const fallbackPort = await request(app).get('/health').set('Origin', 'http://localhost:3001')
    const external = await request(app).get('/health').set('Origin', 'https://example.com')

    expect(fallbackPort.headers['access-control-allow-origin']).toBe('http://localhost:3001')
    expect(external.headers['access-control-allow-origin']).toBeUndefined()
  })
})
