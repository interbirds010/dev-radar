import cors from '@koa/cors'
import Koa from 'koa'
import type { AgentHealth } from '@dev-radar/shared'
import {
  AGENT_VERSION,
  DISCOVERY_CACHE_TTL_MS,
  DISCOVERY_MAX_DEPTH,
  DISCOVERY_SCAN_ROOT,
  isDashboardOriginAllowed,
} from './config.js'
import { createProjectDiscoveryService, type ProjectDiscoveryService } from './project-service.js'

export interface AgentAppOptions {
  projectDiscovery?: ProjectDiscoveryService
}

export function createAgentApp(options: AgentAppOptions = {}): Koa {
  const app = new Koa()
  const projectDiscovery = options.projectDiscovery ?? createProjectDiscoveryService({
    scanRoot: DISCOVERY_SCAN_ROOT,
    maxDepth: DISCOVERY_MAX_DEPTH,
    cacheTtlMs: DISCOVERY_CACHE_TTL_MS,
  })
  app.use(
    cors({
      origin: (context) => {
        const origin = context.get('Origin')
        return isDashboardOriginAllowed(origin) ? origin : ''
      },
      allowMethods: ['GET'],
    }),
  )

  app.use(async (context) => {
    if (context.method === 'GET' && context.path === '/health') {
      const health: AgentHealth = {
        ok: true,
        service: 'dev-radar-agent',
        version: AGENT_VERSION,
      }

      context.status = 200
      context.body = health
      return
    }

    if (context.method === 'GET' && context.path === '/projects') {
      context.status = 200
      context.body = await projectDiscovery.getProjects()
      return
    }

    context.status = 404
    context.body = { error: 'Not found' }
  })

  return app
}
