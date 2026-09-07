export interface AgentHealth {
  ok: true
  service: 'dev-radar-agent'
  version: string
}

export interface ProjectSummary {
  id: string
  name: string
  path: string
}

export interface ProjectDiscoveryWarning {
  path: string
  code: string
}

export interface ProjectDiscoveryResponse {
  scanRoot: string
  projects: ProjectSummary[]
  warnings: ProjectDiscoveryWarning[]
  durationMs: number
  cached: boolean
}
