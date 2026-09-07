import request from 'supertest'
import { describe, expect, it } from 'vitest'
import type { GitStatusSummary, ProjectDiscoveryResponse } from '@dev-radar/shared'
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
    }).callback()).get('/projects')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      ...projectsResponse,
      projects: [{ ...projectsResponse.projects[0], git: gitStatus }],
      gitDurationMs: 4.2,
      gitCached: false,
    })
  })

  it('bypasses only the Git cache on explicit refresh', async () => {
    let forceValue = false
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async (_projects, options) => {
          forceValue = options?.force ?? false
          return { statuses: [gitStatus], durationMs: 1, cached: false }
        },
      },
    }).callback()).get('/projects?refresh=1')

    expect(response.status).toBe(200)
    expect(forceValue).toBe(true)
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
