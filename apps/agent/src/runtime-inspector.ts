import { basename, resolve } from 'node:path'
import type { ProjectSummary, RuntimeSummary } from '@dev-radar/shared'
import type { ProcessSnapshotRecord, RuntimeSnapshot, TcpConnectionRecord } from './process-adapter.js'

const webRuntimePattern = /(?:^|[\\/\s"'])(?:nuxt|vite|next(?:\.js)?|webpack-dev-server|astro)(?:[\\/\s"'.@]|$)/i
const localAddresses = new Set(['127.0.0.1', '::1', '0.0.0.0', '::', '*'])
const ignoredDirectExecutables = new Set(['git.exe', 'powershell.exe', 'pwsh.exe', 'conhost.exe'])

export function inspectProjectRuntimes(
  projects: readonly ProjectSummary[],
  snapshot: RuntimeSnapshot,
  maxTreeDepth: number,
): RuntimeSummary[] {
  const directOwners = assignDirectOwners(projects, snapshot.processes)
  const owners = inheritOwners(snapshot.processes, directOwners, maxTreeDepth)
  const processByPid = new Map(snapshot.processes.map((process) => [process.pid, process]))

  return projects.map((project) => {
    const matchedProcesses = snapshot.processes
      .filter((process) => owners.get(process.pid) === project.id)
      .sort((left, right) => left.pid - right.pid)
    const ports = snapshot.connections
      .filter((connection) => connection.state.toLowerCase() === 'listen')
      .filter((connection) => owners.get(connection.pid) === project.id)
      .map(({ port, address, pid }) => ({ port, address, pid }))
      .sort(comparePorts)
      .filter((port, index, all) => index === 0 || portKey(port) !== portKey(all[index - 1]!))
    const primaryPort = ports
      .filter((port) => localAddresses.has(port.address))
      .filter((port) => webRuntimePattern.test(processByPid.get(port.pid)?.commandLine ?? ''))
      .sort(comparePrimaryPorts)[0]
    const listeningPids = new Set(ports.map((port) => port.pid))
    const summaryProcesses = matchedProcesses.filter((process) => listeningPids.has(process.pid))
    if (!summaryProcesses.length && matchedProcesses[0]) summaryProcesses.push(matchedProcesses[0])

    return {
      repositoryId: project.id,
      status: matchedProcesses.length ? 'running' : 'stopped',
      processes: summaryProcesses.map((process) => ({
        pid: process.pid,
        parentPid: process.parentPid || null,
        executable: safeExecutableName(process.executable),
      })),
      ports,
      primaryUrl: primaryPort ? `http://localhost:${primaryPort.port}` : null,
      error: null,
    }
  })
}

export function unknownRuntime(
  repositoryId: string,
  error: 'timeout' | 'unavailable',
): RuntimeSummary {
  return {
    repositoryId,
    status: 'unknown',
    processes: [],
    ports: [],
    primaryUrl: null,
    error,
  }
}

function assignDirectOwners(
  projects: readonly ProjectSummary[],
  processes: readonly ProcessSnapshotRecord[],
): Map<number, string> {
  const owners = new Map<number, string>()

  for (const process of processes) {
    if (ignoredDirectExecutables.has(safeExecutableName(process.executable)?.toLowerCase() ?? '')) {
      continue
    }
    const matches = projects
      .filter((project) => commandContainsPath(process.commandLine, project.path))
      .sort((left, right) => normalizePath(right.path).length - normalizePath(left.path).length)
    if (matches[0]) owners.set(process.pid, matches[0].id)
  }

  return owners
}

function inheritOwners(
  processes: readonly ProcessSnapshotRecord[],
  directOwners: ReadonlyMap<number, string>,
  maxDepth: number,
): Map<number, string> {
  const owners = new Map(directOwners)
  const processByPid = new Map(processes.map((process) => [process.pid, process]))

  for (const process of [...processes].sort((left, right) => left.pid - right.pid)) {
    if (owners.has(process.pid)) continue
    const visited = new Set([process.pid])
    let parentPid = process.parentPid

    for (let depth = 0; depth < maxDepth && parentPid > 0; depth += 1) {
      if (visited.has(parentPid)) break
      visited.add(parentPid)
      const owner = directOwners.get(parentPid)
      if (owner) {
        owners.set(process.pid, owner)
        break
      }
      const parent = processByPid.get(parentPid)
      if (!parent) break
      parentPid = parent.parentPid
    }
  }

  return owners
}

function commandContainsPath(commandLine: string | null, projectPath: string): boolean {
  if (!commandLine) return false
  const command = normalizeCommand(commandLine)
  const project = normalizePath(projectPath)
  let index = command.indexOf(project)

  while (index >= 0) {
    const before = index === 0 ? '' : command[index - 1]!
    const after = command[index + project.length] ?? ''
    const beforeBoundary = !before || /[\s"'=([{]/.test(before)
    const afterBoundary = !after || /[\\/\s"'),\]}]/.test(after)
    if (beforeBoundary && afterBoundary) return true
    index = command.indexOf(project, index + 1)
  }

  return false
}

function normalizePath(path: string): string {
  return normalizeCommand(resolve(path)).replace(/[\\/]+$/, '')
}

function normalizeCommand(value: string): string {
  return value.replaceAll('/', '\\').toLowerCase()
}

function safeExecutableName(executable: string | null): string | null {
  return executable ? basename(executable.replaceAll('\\', '/')) : null
}

function comparePorts(
  left: Pick<TcpConnectionRecord, 'port' | 'address' | 'pid'>,
  right: Pick<TcpConnectionRecord, 'port' | 'address' | 'pid'>,
): number {
  return left.port - right.port || left.pid - right.pid || left.address.localeCompare(right.address)
}

function comparePrimaryPorts(
  left: Pick<TcpConnectionRecord, 'port' | 'address' | 'pid'>,
  right: Pick<TcpConnectionRecord, 'port' | 'address' | 'pid'>,
): number {
  return addressRank(left.address) - addressRank(right.address) || comparePorts(left, right)
}

function addressRank(address: string): number {
  return address === '127.0.0.1' || address === '::1' ? 0 : 1
}

function portKey(port: { port: number; address: string; pid: number }): string {
  return `${port.port}:${port.address}:${port.pid}`
}
