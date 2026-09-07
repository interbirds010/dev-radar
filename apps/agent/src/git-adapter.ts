import { execFile } from 'node:child_process'

export interface GitCommandResult {
  stdout: string
  stderr: string
}

export type GitCommandFailureReason = 'timeout' | 'command-failed'

export class GitCommandError extends Error {
  constructor(
    public readonly reason: GitCommandFailureReason,
    public readonly exitCode: number | null,
  ) {
    super(reason === 'timeout' ? 'Git command timed out' : 'Git command failed')
    this.name = 'GitCommandError'
  }
}

export interface GitAdapter {
  run(repositoryPath: string, args: readonly string[]): Promise<GitCommandResult>
}

export interface GitAdapterOptions {
  timeoutMs: number
  maxBufferBytes?: number
}

export function createGitAdapter(options: GitAdapterOptions): GitAdapter {
  const maxBuffer = options.maxBufferBytes ?? 64 * 1024

  return {
    run(repositoryPath, args) {
      return new Promise((resolve, reject) => {
        execFile(
          'git',
          ['-C', repositoryPath, ...args],
          {
            encoding: 'utf8',
            env: {
              ...process.env,
              GIT_TERMINAL_PROMPT: '0',
              GCM_INTERACTIVE: 'Never',
            },
            maxBuffer,
            timeout: options.timeoutMs,
            windowsHide: true,
          },
          (error, stdout, stderr) => {
            if (!error) {
              resolve({ stdout, stderr })
              return
            }

            const timedOut = error.killed || error.signal === 'SIGTERM'
            const exitCode = typeof error.code === 'number' ? error.code : null
            reject(new GitCommandError(timedOut ? 'timeout' : 'command-failed', exitCode))
          },
        )
      })
    },
  }
}
