import { describe, expect, it, vi } from 'vitest'
import type { ProjectSummary } from '@dev-radar/shared'
import {
  createPowerShellRunner,
  createWindowsRuntimeAdapter,
  parseProcessSnapshot,
  parseTcpSnapshot,
  RuntimeSnapshotError,
  type RuntimeSnapshot,
} from './process-adapter.js'
import { inspectProjectRuntimes } from './runtime-inspector.js'
import { createRuntimeService } from './runtime-service.js'

const devRadar: ProjectSummary = {
  id: 'repo_dev_radar',
  name: 'DevRadar',
  path: 'C:\\Users\\dev\\Documents\\DevRadar',
}

function snapshot(
  processes: RuntimeSnapshot['processes'],
  connections: RuntimeSnapshot['connections'] = [],
): RuntimeSnapshot {
  return { processes, connections, processDurationMs: 10, portDurationMs: 12 }
}

describe('Windows runtime snapshot parsing', () => {
  it('parses deterministic process and TCP JSON records', () => {
    expect(parseProcessSnapshot('[{"pid":12,"parentPid":4,"executable":"C:\\\\node.exe","commandLine":"node app.js"}]'))
      .toEqual([{ pid: 12, parentPid: 4, executable: 'C:\\node.exe', commandLine: 'node app.js' }])
    expect(parseTcpSnapshot('[{"address":"127.0.0.1","port":3001,"pid":12,"state":"Listen"}]'))
      .toEqual([{ address: '127.0.0.1', port: 3001, pid: 12, state: 'Listen' }])
  })

  it('takes one process and one port snapshot', async () => {
    const run = vi.fn()
      .mockResolvedValueOnce('[{"pid":12,"parentPid":4,"executable":"node.exe","commandLine":null}]')
      .mockResolvedValueOnce('[{"address":"::1","port":3001,"pid":12,"state":"Listen"}]')
    const result = await createWindowsRuntimeAdapter({ run }).capture()

    expect(run).toHaveBeenCalledTimes(2)
    expect(result.processes).toHaveLength(1)
    expect(result.connections).toHaveLength(1)
  })

  it('bounds output and command duration', async () => {
    await expect(createPowerShellRunner({ timeoutMs: 5_000, maxBufferBytes: 64 }).run("'x' * 1000"))
      .rejects.toMatchObject({ reason: 'unavailable' })
    await expect(createPowerShellRunner({ timeoutMs: 50 }).run('Start-Sleep -Milliseconds 1000'))
      .rejects.toMatchObject({ reason: 'timeout' })
  })
})

describe('project runtime matching', () => {
  it('matches an exact project path and blocks similarly named paths', () => {
    const result = inspectProjectRuntimes([devRadar], snapshot([
      { pid: 10, parentPid: 1, executable: 'node.exe', commandLine: 'node C:\\Users\\dev\\Documents\\DevRadar\\server.js' },
      { pid: 11, parentPid: 1, executable: 'node.exe', commandLine: 'node C:\\Users\\dev\\Documents\\DevRadar-copy\\server.js' },
    ]), 8)[0]!

    expect(result.status).toBe('running')
    expect(result.processes.map(({ pid }) => pid)).toEqual([10])
  })

  it('assigns nested paths to only the most specific project', () => {
    const nested = { ...devRadar, id: 'nested', path: `${devRadar.path}\\packages\\app` }
    const result = inspectProjectRuntimes([devRadar, nested], snapshot([
      { pid: 10, parentPid: 1, executable: 'node.exe', commandLine: `node ${nested.path}\\server.js` },
    ]), 8)

    expect(result[0]?.status).toBe('stopped')
    expect(result[1]?.processes.map(({ pid }) => pid)).toEqual([10])
  })

  it('inherits child processes and their multiple LISTEN ports', () => {
    const result = inspectProjectRuntimes([devRadar], snapshot([
      { pid: 10, parentPid: 1, executable: 'pnpm.exe', commandLine: `pnpm --dir "${devRadar.path}" dev` },
      { pid: 20, parentPid: 10, executable: 'C:\\node.exe', commandLine: 'node nuxt dev' },
      { pid: 30, parentPid: 20, executable: 'worker.exe', commandLine: 'worker' },
    ], [
      { address: '::1', port: 3001, pid: 20, state: 'Listen' },
      { address: '127.0.0.1', port: 47831, pid: 30, state: 'Listen' },
      { address: '127.0.0.1', port: 55000, pid: 20, state: 'Established' },
    ]), 8)[0]!

    expect(result.status).toBe('running')
    expect(result.processes.map(({ pid }) => pid)).toEqual([20, 30])
    expect(result.ports.map(({ port }) => port)).toEqual([3001, 47831])
    expect(result.primaryUrl).toBe('http://localhost:3001')
  })

  it('protects against process tree loops and unrelated shared runtimes', () => {
    const result = inspectProjectRuntimes([devRadar], snapshot([
      { pid: 10, parentPid: 11, executable: 'node.exe', commandLine: 'node shared.js' },
      { pid: 11, parentPid: 10, executable: 'node.exe', commandLine: 'node worker.js' },
      { pid: 12, parentPid: 1, executable: 'node.exe', commandLine: 'node other-project.js' },
    ]), 8)[0]!

    expect(result.status).toBe('stopped')
    expect(result.processes).toEqual([])
  })

  it('ignores transient Git inspection processes even when they contain the project path', () => {
    const result = inspectProjectRuntimes([devRadar], snapshot([
      { pid: 10, parentPid: 1, executable: 'git.exe', commandLine: `git -C ${devRadar.path} status` },
      { pid: 11, parentPid: 10, executable: 'conhost.exe', commandLine: null },
    ]), 8)[0]!

    expect(result.status).toBe('stopped')
  })

  it('does not expose raw command lines or secrets', () => {
    const [result] = inspectProjectRuntimes([devRadar], snapshot([
      { pid: 10, parentPid: 1, executable: 'C:\\Program Files\\node.exe', commandLine: `node "${devRadar.path}\\server.js" --token=secret` },
    ]), 8)

    expect(result?.processes).toEqual([{ pid: 10, parentPid: 1, executable: 'node.exe' }])
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(JSON.stringify(result)).not.toContain('commandLine')
  })

  it('orders processes and ports deterministically', () => {
    const [result] = inspectProjectRuntimes([devRadar], snapshot([
      { pid: 20, parentPid: 10, executable: 'node.exe', commandLine: `node ${devRadar.path}\\b.js` },
      { pid: 10, parentPid: 1, executable: 'node.exe', commandLine: `node ${devRadar.path}\\a.js` },
    ], [
      { address: '::', port: 4000, pid: 20, state: 'Listen' },
      { address: '::1', port: 3001, pid: 10, state: 'Listen' },
    ]), 8)

    expect(result?.processes.map(({ pid }) => pid)).toEqual([10, 20])
    expect(result?.ports.map(({ port }) => port)).toEqual([3001, 4000])
  })
})

describe('runtime service', () => {
  it('caches snapshots and supports forced refresh', async () => {
    const capture = vi.fn(async () => snapshot([]))
    const service = createRuntimeService({
      adapter: { capture }, cacheTtlMs: 2_000, maxTreeDepth: 8,
    })

    const first = await service.inspectProjects([devRadar])
    const cached = await service.inspectProjects([devRadar])
    const forced = await service.inspectProjects([devRadar], { force: true })

    expect(first.statuses[0]?.status).toBe('stopped')
    expect(cached.cached).toBe(true)
    expect(forced.cached).toBe(false)
    expect(capture).toHaveBeenCalledTimes(2)
  })

  it('returns unknown for snapshot failures and timeouts', async () => {
    const service = createRuntimeService({
      adapter: { capture: async () => { throw new RuntimeSnapshotError('timeout') } },
      cacheTtlMs: 2_000,
      maxTreeDepth: 8,
    })

    const result = await service.inspectProjects([devRadar])
    expect(result.statuses[0]).toMatchObject({ status: 'unknown', error: 'timeout' })
  })
})
