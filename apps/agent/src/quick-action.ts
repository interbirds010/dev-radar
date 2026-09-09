import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { GitHubSummary, ProjectOpenAction, ProjectOpenActionResponse, ProjectSummary, RuntimeSummary } from '@dev-radar/shared'

export interface SafeLaunchRequest {
  executable: string
  args: string[]
  cwd?: string
  shell: false
}

export interface ProcessLauncher {
  launch(request: SafeLaunchRequest): Promise<void>
}

export interface QuickActionInput {
  action: ProjectOpenAction
  project: ProjectSummary
  runtime?: RuntimeSummary
  github?: GitHubSummary
}

export interface QuickActionService {
  execute(input: QuickActionInput): Promise<ProjectOpenActionResponse>
}

export class QuickActionError extends Error {
  constructor(
    readonly code: 'action_unavailable',
    readonly safeMessage: string,
  ) {
    super(code)
  }
}

interface QuickActionOptions {
  launcher?: ProcessLauncher
  fileExists?: (path: string) => Promise<boolean>
  environment?: NodeJS.ProcessEnv
}

export function createQuickActionService(options: QuickActionOptions = {}): QuickActionService {
  const launcher = options.launcher ?? createProcessLauncher()
  const fileExists = options.fileExists ?? pathExists
  const environment = options.environment ?? process.env

  return {
    async execute(input) {
      try {
        await launcher.launch(await launchRequest(input, fileExists, environment))
        return { ok: true, action: input.action }
      } catch (error) {
        if (error instanceof QuickActionError) throw error
        throw unavailable(input.action)
      }
    },
  }
}

export function createProcessLauncher(): ProcessLauncher {
  return {
    launch: request => new Promise((resolve, reject) => {
      const child = spawn(request.executable, request.args, {
        cwd: request.cwd,
        shell: request.shell,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    }),
  }
}

async function launchRequest(
  input: QuickActionInput,
  fileExists: (path: string) => Promise<boolean>,
  environment: NodeJS.ProcessEnv,
): Promise<SafeLaunchRequest> {
  if (input.action === 'vscode') {
    const executable = await findVsCode(fileExists, environment)
    if (!executable) throw unavailable(input.action)
    return { executable, args: [input.project.path], shell: false }
  }
  if (input.action === 'folder') {
    return { executable: explorerExecutable(environment), args: [input.project.path], shell: false }
  }
  if (input.action === 'terminal') {
    const executable = await findWindowsTerminal(fileExists, environment)
    if (!executable) throw unavailable(input.action)
    return { executable, args: ['-d', input.project.path], cwd: input.project.path, shell: false }
  }
  if (input.action === 'runtime-url') {
    const url = safeLoopbackUrl(input.runtime?.primaryUrl)
    if (!url) throw unavailable(input.action)
    return { executable: explorerExecutable(environment), args: [url], shell: false }
  }
  const url = safeGitHubUrl(input.github)
  if (!url) throw unavailable(input.action)
  return { executable: explorerExecutable(environment), args: [url], shell: false }
}

async function findVsCode(fileExists: (path: string) => Promise<boolean>, environment: NodeJS.ProcessEnv): Promise<string | null> {
  const candidates = [
    environment.LOCALAPPDATA && join(environment.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
    environment.ProgramFiles && join(environment.ProgramFiles, 'Microsoft VS Code', 'Code.exe'),
    environment['ProgramFiles(x86)'] && join(environment['ProgramFiles(x86)'], 'Microsoft VS Code', 'Code.exe'),
  ].filter((path): path is string => Boolean(path))

  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate
  }
  return null
}

async function findWindowsTerminal(fileExists: (path: string) => Promise<boolean>, environment: NodeJS.ProcessEnv): Promise<string | null> {
  if (!environment.LOCALAPPDATA) return null
  const candidate = join(environment.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe')
  return await fileExists(candidate) ? candidate : null
}

function explorerExecutable(environment: NodeJS.ProcessEnv): string {
  return join(environment.SystemRoot?.trim() || 'C:\\Windows', 'explorer.exe')
}

function safeLoopbackUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) return null
    if (url.username || url.password) return null
    return url.toString()
  } catch { return null }
}

function safeGitHubUrl(github: GitHubSummary | undefined): string | null {
  if (github?.status !== 'available' || !github.repository?.url) return null
  try {
    const url = new URL(github.repository.url)
    const segments = url.pathname.split('/').filter(Boolean)
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.search || url.hash || segments.length !== 2) return null
    return url.toString()
  } catch { return null }
}

function unavailable(action: ProjectOpenAction): QuickActionError {
  const message: Record<ProjectOpenAction, string> = {
    vscode: 'VS Code를 열 수 없습니다.',
    folder: '프로젝트 폴더를 열 수 없습니다.',
    terminal: '터미널을 열 수 없습니다.',
    'runtime-url': '실행 중인 앱 주소를 확인할 수 없습니다.',
    github: 'GitHub 저장소를 열 수 없습니다.',
  }
  return new QuickActionError('action_unavailable', message[action])
}

async function pathExists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}
