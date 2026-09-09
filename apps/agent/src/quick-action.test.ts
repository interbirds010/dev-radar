import { describe, expect, it, vi } from 'vitest'
import type { GitHubSummary, ProjectSummary, RuntimeSummary } from '@dev-radar/shared'
import { createQuickActionService, QuickActionError, type ProcessLauncher, type SafeLaunchRequest } from './quick-action.js'

const project: ProjectSummary = { id: 'repo_123', name: 'DevRadar', path: 'C:\\Users\\dev\\DevRadar' }

function runtime(primaryUrl: string | null): RuntimeSummary {
  return { repositoryId: project.id, status: primaryUrl ? 'running' : 'stopped', processes: [], ports: [], primaryUrl, error: null }
}

function github(status: GitHubSummary['status'] = 'available', url = 'https://github.com/interbirds010/dev-radar'): GitHubSummary {
  return {
    repositoryId: project.id, status, authenticated: status === 'available',
    repository: status === 'available' ? { owner: 'interbirds010', name: 'dev-radar', url, defaultBranch: 'main' } : null,
    remote: null, pullRequests: null, ci: null, fetchedAt: null,
  }
}

function harness(fileExists: (path: string) => Promise<boolean> = async () => true) {
  const requests: SafeLaunchRequest[] = []
  const launcher: ProcessLauncher = { launch: vi.fn(async request => { requests.push(request) }) }
  const service = createQuickActionService({
    launcher, fileExists,
    environment: { LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local', ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows' },
  })
  return { service, launcher, requests }
}

describe('safe project quick actions', () => {
  it('opens the project with a fixed VS Code executable and one path argument', async () => {
    const { service, requests } = harness()
    await expect(service.execute({ action: 'vscode', project })).resolves.toEqual({ ok: true, action: 'vscode' })
    expect(requests[0]).toEqual({ executable: 'C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', args: [project.path], shell: false })
  })

  it('returns a safe unavailable error when VS Code is not installed in a known location', async () => {
    const { service } = harness(async () => false)
    await expect(service.execute({ action: 'vscode', project })).rejects.toMatchObject({ code: 'action_unavailable', safeMessage: 'VS Code를 열 수 없습니다.' })
  })

  it('opens Explorer with the resolved project root as one argument', async () => {
    const { service, requests } = harness()
    await service.execute({ action: 'folder', project })
    expect(requests[0]).toEqual({ executable: 'C:\\Windows\\explorer.exe', args: [project.path], shell: false })
  })

  it('opens Windows Terminal at the resolved project root without a command', async () => {
    const { service, requests } = harness()
    await service.execute({ action: 'terminal', project })
    expect(requests[0]).toEqual({ executable: 'C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe', args: ['-d', project.path], cwd: project.path, shell: false })
  })

  it('opens only an allowed Runtime loopback URL from metadata', async () => {
    const { service, requests } = harness()
    await service.execute({ action: 'runtime-url', project, runtime: runtime('http://localhost:3000') })
    expect(requests[0]).toEqual({ executable: 'C:\\Windows\\explorer.exe', args: ['http://localhost:3000/'], shell: false })
  })

  it.each([null, 'https://example.com', 'http://user:secret@localhost:3000', 'file:///C:/secret'])('rejects unavailable or unsafe Runtime URL metadata: %s', async value => {
    const { service } = harness()
    await expect(service.execute({ action: 'runtime-url', project, runtime: runtime(value) })).rejects.toBeInstanceOf(QuickActionError)
  })

  it('opens only a sanitized GitHub repository URL from existing metadata', async () => {
    const { service, requests } = harness()
    await service.execute({ action: 'github', project, github: github() })
    expect(requests[0]).toEqual({ executable: 'C:\\Windows\\explorer.exe', args: ['https://github.com/interbirds010/dev-radar'], shell: false })
  })

  it.each([
    github('unsupported'),
    github('available', 'https://example.com/interbirds010/dev-radar'),
    github('available', 'https://user:secret@github.com/interbirds010/dev-radar'),
    github('available', 'https://github.com/interbirds010/dev-radar/issues'),
  ])('rejects unavailable or unsafe GitHub metadata', async githubInput => {
    const { service } = harness()
    await expect(service.execute({ action: 'github', project, github: githubInput })).rejects.toBeInstanceOf(QuickActionError)
  })

  it('keeps path metacharacters inside one argument and always disables shell parsing', async () => {
    const { service, requests } = harness()
    const unusual = { ...project, path: 'C:\\repo & calc.exe --flag' }
    await service.execute({ action: 'folder', project: unusual })
    expect(requests[0]).toMatchObject({ args: [unusual.path], shell: false })
    expect(requests[0]?.executable).toBe('C:\\Windows\\explorer.exe')
  })

  it('converts raw launcher failures to a path-free safe error', async () => {
    const launcher: ProcessLauncher = { launch: async () => { throw new Error('ENOENT C:\\Users\\secret\\DevRadar') } }
    const service = createQuickActionService({ launcher, fileExists: async () => true, environment: { LOCALAPPDATA: 'C:\\Local' } })
    let caught: unknown
    try { await service.execute({ action: 'folder', project }) } catch (error) { caught = error }
    expect(caught).toMatchObject({ code: 'action_unavailable', safeMessage: '프로젝트 폴더를 열 수 없습니다.' })
    expect(JSON.stringify(caught)).not.toContain('Users')
  })
})
