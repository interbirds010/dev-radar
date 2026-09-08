import { execFile } from 'node:child_process'

export type GitHubCommandFailureReason = 'timeout' | 'unavailable' | 'command-failed'

export class GitHubCommandError extends Error {
  constructor(
    public readonly reason: GitHubCommandFailureReason,
    public readonly exitCode: number | null,
  ) {
    super(`GitHub CLI ${reason}`)
    this.name = 'GitHubCommandError'
  }
}

export interface GitHubAuthentication {
  available: boolean
  authenticated: boolean
  userLogin: string | null
}

export interface GitHubAdapter {
  checkAuthentication(): Promise<GitHubAuthentication>
  runJson<T>(args: readonly string[]): Promise<T>
}

export interface GitHubAdapterOptions {
  timeoutMs: number
  maxBufferBytes?: number
}

export function mapAuthenticationStatus(
  state: 'authenticated' | 'unauthenticated' | 'unavailable',
  userLogin: string | null = null,
): GitHubAuthentication {
  return {
    available: state !== 'unavailable',
    authenticated: state === 'authenticated',
    userLogin: state === 'authenticated' ? userLogin : null,
  }
}

interface CommandResult {
  stdout: string
}

export function createGitHubAdapter(options: GitHubAdapterOptions): GitHubAdapter {
  const maxBuffer = options.maxBufferBytes ?? 128 * 1024

  async function run(args: readonly string[]): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
      execFile('gh', [...args], {
        encoding: 'utf8',
        env: { ...process.env, GH_PROMPT_DISABLED: '1' },
        maxBuffer,
        timeout: options.timeoutMs,
        windowsHide: true,
      }, (error, stdout) => {
        if (!error) {
          resolve({ stdout })
          return
        }

        const timedOut = error.killed || error.signal === 'SIGTERM'
        const unavailable = error.code === 'ENOENT'
        const exitCode = typeof error.code === 'number' ? error.code : null
        reject(new GitHubCommandError(timedOut ? 'timeout' : unavailable ? 'unavailable' : 'command-failed', exitCode))
      })
    })
  }

  return {
    async checkAuthentication() {
      try {
        await run(['auth', 'status'])
      } catch (error) {
        if (error instanceof GitHubCommandError && error.reason === 'command-failed') {
          return mapAuthenticationStatus('unauthenticated')
        }
        throw error
      }

      let userLogin: string | null = null
      try {
        userLogin = (await run(['api', 'user', '--jq', '.login'])).stdout.trim() || null
      } catch {
        // Authentication succeeded. User identity is optional metadata.
      }
      return mapAuthenticationStatus('authenticated', userLogin)
    },

    async runJson<T>(args: readonly string[]): Promise<T> {
      const result = await run(args)
      try {
        return JSON.parse(result.stdout) as T
      } catch {
        throw new GitHubCommandError('command-failed', null)
      }
    },
  }
}
