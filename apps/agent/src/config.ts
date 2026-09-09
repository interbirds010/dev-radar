import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const AGENT_HOST = '127.0.0.1' as const
export const AGENT_PORT = 47831
export const AGENT_VERSION = '0.1.0'
export const DISCOVERY_MAX_DEPTH = readIntegerSetting('DEVRADAR_SCAN_MAX_DEPTH', 4, 1, 8)
export const DISCOVERY_CACHE_TTL_MS = 15_000
export const GIT_COMMAND_TIMEOUT_MS = 3_000
export const GIT_REVERT_COMMAND_TIMEOUT_MS = 15_000
export const GIT_PUSH_COMMAND_TIMEOUT_MS = 20_000
export const GIT_INSPECTION_CONCURRENCY = 4
export const GIT_STATUS_CACHE_TTL_MS = 4_000
export const GITHUB_COMMAND_TIMEOUT_MS = 8_000
export const GITHUB_INSPECTION_CONCURRENCY = 3
export const GITHUB_STATUS_CACHE_TTL_MS = 45_000
export const RUNTIME_COMMAND_TIMEOUT_MS = 5_000
export const RUNTIME_SNAPSHOT_CACHE_TTL_MS = 2_000
export const RUNTIME_PROCESS_TREE_MAX_DEPTH = 8
export const DISCOVERY_SCAN_ROOT = resolve(
  process.env.DEVRADAR_SCAN_ROOT?.trim() || join(homedir(), 'Documents'),
)
export const WORK_CONTEXT_DATA_DIR = resolve(
  process.env.DEVRADAR_DATA_DIR?.trim()
    || join(process.env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local'), 'DevRadar', 'data'),
)

const loopbackOriginPattern = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/

export function isDashboardOriginAllowed(origin: string): boolean {
  const configuredOrigins = process.env.DEV_RADAR_DASHBOARD_ORIGINS
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  if (configuredOrigins?.length) return configuredOrigins.includes(origin)
  return loopbackOriginPattern.test(origin)
}

function readIntegerSetting(name: string, fallback: number, minimum: number, maximum: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback
}
