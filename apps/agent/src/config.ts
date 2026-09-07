export const AGENT_HOST = '127.0.0.1' as const
export const AGENT_PORT = 47831
export const AGENT_VERSION = '0.1.0'

const loopbackOriginPattern = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/

export function isDashboardOriginAllowed(origin: string): boolean {
  const configuredOrigins = process.env.DEV_RADAR_DASHBOARD_ORIGINS
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  if (configuredOrigins?.length) return configuredOrigins.includes(origin)
  return loopbackOriginPattern.test(origin)
}
