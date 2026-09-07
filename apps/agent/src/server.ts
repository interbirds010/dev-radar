import { createAgentApp } from './app.js'
import { AGENT_HOST, AGENT_PORT } from './config.js'

const app = createAgentApp()
const server = app.listen(AGENT_PORT, AGENT_HOST, () => {
  console.log(`DevRadar agent listening on http://${AGENT_HOST}:${AGENT_PORT}`)
})

let isShuttingDown = false

function shutdown(signal: string): void {
  if (isShuttingDown) return
  isShuttingDown = true

  console.log(`Received ${signal}; stopping DevRadar agent`)
  server.close((error) => {
    if (error) {
      console.error('Failed to stop DevRadar agent cleanly', error)
      process.exitCode = 1
    }
  })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
