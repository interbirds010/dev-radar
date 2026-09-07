import { execFile } from 'node:child_process'

const processSnapshotScript = String.raw`
$ErrorActionPreference = 'Stop'
$items = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -gt 0 } | ForEach-Object {
  [pscustomobject]@{
    pid = [int]$_.ProcessId
    parentPid = [int]$_.ParentProcessId
    executable = if ($_.ExecutablePath) { [string]$_.ExecutablePath } else { [string]$_.Name }
    commandLine = if ($_.CommandLine) { [string]$_.CommandLine } else { $null }
  }
})
ConvertTo-Json -InputObject $items -Compress -Depth 3
`

const portSnapshotScript = String.raw`
$ErrorActionPreference = 'Stop'
$items = @(Get-NetTCPConnection -State Listen | ForEach-Object {
  [pscustomobject]@{
    address = [string]$_.LocalAddress
    port = [int]$_.LocalPort
    pid = [int]$_.OwningProcess
    state = 'Listen'
  }
})
ConvertTo-Json -InputObject $items -Compress -Depth 3
`

export interface ProcessSnapshotRecord {
  pid: number
  parentPid: number
  executable: string | null
  commandLine: string | null
}

export interface TcpConnectionRecord {
  address: string
  port: number
  pid: number
  state: string
}

export interface RuntimeSnapshot {
  processes: ProcessSnapshotRecord[]
  connections: TcpConnectionRecord[]
  processDurationMs: number
  portDurationMs: number
}

export type RuntimeSnapshotFailureReason = 'timeout' | 'unavailable'

export class RuntimeSnapshotError extends Error {
  constructor(public readonly reason: RuntimeSnapshotFailureReason) {
    super(reason === 'timeout' ? 'Runtime snapshot timed out' : 'Runtime snapshot unavailable')
    this.name = 'RuntimeSnapshotError'
  }
}

export interface RuntimeAdapter {
  capture(): Promise<RuntimeSnapshot>
}

export interface CommandRunner {
  run(script: string): Promise<string>
}

export function createWindowsRuntimeAdapter(runner: CommandRunner): RuntimeAdapter {
  return {
    async capture() {
      const processStartedAt = performance.now()
      const processPromise = runner.run(processSnapshotScript).then((output) => ({
        records: parseProcessSnapshot(output),
        durationMs: elapsedSince(processStartedAt),
      }))
      const portStartedAt = performance.now()
      const portPromise = runner.run(portSnapshotScript).then((output) => ({
        records: parseTcpSnapshot(output),
        durationMs: elapsedSince(portStartedAt),
      }))
      const [processes, ports] = await Promise.all([processPromise, portPromise])

      return {
        processes: processes.records,
        connections: ports.records,
        processDurationMs: processes.durationMs,
        portDurationMs: ports.durationMs,
      }
    },
  }
}

export function createPowerShellRunner(options: {
  timeoutMs: number
  maxBufferBytes?: number
}): CommandRunner {
  return {
    run(script) {
      return new Promise((resolve, reject) => {
        execFile(
          'powershell.exe',
          ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
          {
            encoding: 'utf8',
            maxBuffer: options.maxBufferBytes ?? 1024 * 1024,
            timeout: options.timeoutMs,
            windowsHide: true,
          },
          (error, stdout) => {
            if (!error) {
              resolve(stdout)
              return
            }

            const timedOut = error.killed || error.signal === 'SIGTERM'
            reject(new RuntimeSnapshotError(timedOut ? 'timeout' : 'unavailable'))
          },
        )
      })
    },
  }
}

export function parseProcessSnapshot(output: string): ProcessSnapshotRecord[] {
  return parseJsonArray(output).map((value) => {
    const record = asRecord(value)
    return {
      pid: positiveInteger(record.pid, 'pid'),
      parentPid: nonNegativeInteger(record.parentPid, 'parentPid'),
      executable: nullableString(record.executable, 'executable'),
      commandLine: nullableString(record.commandLine, 'commandLine'),
    }
  })
}

export function parseTcpSnapshot(output: string): TcpConnectionRecord[] {
  return parseJsonArray(output).map((value) => {
    const record = asRecord(value)
    return {
      address: requiredString(record.address, 'address'),
      port: positiveInteger(record.port, 'port'),
      pid: positiveInteger(record.pid, 'pid'),
      state: requiredString(record.state, 'state'),
    }
  })
}

function parseJsonArray(output: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(output.trim() || '[]')
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    throw new RuntimeSnapshotError('unavailable')
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RuntimeSnapshotError('unavailable')
  }
  return value as Record<string, unknown>
}

function positiveInteger(value: unknown, _field: string): number {
  if (!Number.isInteger(value) || Number(value) <= 0) throw new RuntimeSnapshotError('unavailable')
  return Number(value)
}

function nonNegativeInteger(value: unknown, _field: string): number {
  if (!Number.isInteger(value) || Number(value) < 0) throw new RuntimeSnapshotError('unavailable')
  return Number(value)
}

function requiredString(value: unknown, _field: string): string {
  if (typeof value !== 'string' || !value) throw new RuntimeSnapshotError('unavailable')
  return value
}

function nullableString(value: unknown, _field: string): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new RuntimeSnapshotError('unavailable')
  return value
}

function elapsedSince(startedAt: number): number {
  return Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10)
}
