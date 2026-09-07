import request from 'supertest'
import { describe, expect, it } from 'vitest'
import type { ProjectDiscoveryResponse } from '@dev-radar/shared'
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
    }).callback()).get('/projects')

    expect(response.status).toBe(200)
    expect(response.body).toEqual(projectsResponse)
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
