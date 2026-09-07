import cors from '@koa/cors'
import Koa from 'koa'
import type { AgentHealth } from '@dev-radar/shared'
import { AGENT_VERSION, isDashboardOriginAllowed } from './config.js'

export function createAgentApp(): Koa {
  const app = new Koa()
  app.use(
    cors({
      origin: (context) => {
        const origin = context.get('Origin')
        return isDashboardOriginAllowed(origin) ? origin : ''
      },
      allowMethods: ['GET'],
    }),
  )

  app.use((context) => {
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

    context.status = 404
    context.body = { error: 'Not found' }
  })

  return app
}
