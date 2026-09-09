import type {
  GitChangedFileSummary,
  GitFileStatus,
  GitHeadSummary,
  GitStatusSummary,
  GitWorkingTreeSummary,
  ProjectSummary,
} from '@dev-radar/shared'
import { GitCommandError, type GitAdapter, type GitCommandResult } from './git-adapter.js'

const conflictStatuses = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

export interface GitInspector {
  inspect(project: ProjectSummary): Promise<GitStatusSummary>
}

export function createGitInspector(adapter: GitAdapter): GitInspector {
  return {
    async inspect(project) {
      try {
        const statusResult = await adapter.run(project.path, [
          'status',
          '--porcelain=v1',
          '-z',
          '--untracked-files=normal',
        ])
        const workingTree = parsePorcelainStatus(statusResult.stdout)
        const branchResult = await runOptional(adapter, project.path, [
          'symbolic-ref',
          '--quiet',
          '--short',
          'HEAD',
        ])
        const headResult = await runOptional(adapter, project.path, [
          'log',
          '-1',
          '--format=%H%x00%h%x00%s%x00%cI',
        ])
        const head = headResult ? parseHead(headResult.stdout) : null
        const branch = cleanOutput(branchResult?.stdout) || null
        const originResult = await runOptional(adapter, project.path, ['remote', 'get-url', 'origin'])
        const upstreamResult = branch
          ? await runOptional(adapter, project.path, [
              'rev-parse',
              '--abbrev-ref',
              '--symbolic-full-name',
              '@{upstream}',
            ])
          : null
        const upstreamName = cleanOutput(upstreamResult?.stdout) || null
        const divergenceResult = upstreamName
          ? await runOptional(adapter, project.path, [
              'rev-list',
              '--left-right',
              '--count',
              'HEAD...@{upstream}',
            ])
          : null
        const [ahead = 0, behind = 0] = cleanOutput(divergenceResult?.stdout)
          .split(/\s+/)
          .filter(Boolean)
          .map((value) => Number.parseInt(value, 10))

        return {
          repositoryId: project.id,
          available: true,
          branch,
          detached: branch === null && head !== null,
          head,
          workingTree,
          originUrl: sanitizeRemoteUrl(cleanOutput(originResult?.stdout) || null),
          upstream: upstreamName
            ? { name: upstreamName, ahead: ahead || 0, behind: behind || 0 }
            : null,
          error: null,
        }
      } catch (error) {
        return unavailableStatus(
          project.id,
          error instanceof GitCommandError && error.reason === 'timeout' ? 'timeout' : 'unavailable',
        )
      }
    },
  }
}

export function parsePorcelainStatus(output: string): GitWorkingTreeSummary {
  let staged = 0
  let modified = 0
  let untracked = 0
  let conflicted = 0
  const files: GitChangedFileSummary[] = []
  const entries = output.split('\0')

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (!entry || entry.length < 3) continue
    const status = entry.slice(0, 2)
    const path = normalizeRepositoryRelativePath(entry.slice(3))

    if (status === '??') {
      untracked += 1
      if (path) files.push({ path, statuses: ['untracked'] })
      continue
    }

    if (conflictStatuses.has(status) || status.includes('U')) {
      conflicted += 1
      if (path) files.push({ path, statuses: ['conflicted'] })
    } else {
      if (status[0] !== ' ') staged += 1
      if (status[1] !== ' ') modified += 1
      if (path) files.push({ path, statuses: fileStatuses(status) })
    }

    if ('RC'.includes(status[0] ?? '') || 'RC'.includes(status[1] ?? '')) index += 1
  }

  return {
    clean: staged + modified + untracked + conflicted === 0,
    staged,
    modified,
    untracked,
    conflicted,
    files,
  }
}

function fileStatuses(status: string): GitFileStatus[] {
  const statuses: GitFileStatus[] = []
  const indexStatus = status[0]
  const workTreeStatus = status[1]

  if (indexStatus !== ' ') statuses.push('staged')
  if (indexStatus === 'A') statuses.push('added')
  if (indexStatus === 'D' || workTreeStatus === 'D') statuses.push('deleted')
  if (workTreeStatus !== ' ' && workTreeStatus !== 'D') statuses.push('modified')

  return statuses
}

function normalizeRepositoryRelativePath(path: string): string | null {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '')
  if (!normalized || normalized.startsWith('/') || /^[a-z]:\//i.test(normalized)) return null
  return normalized
}

export function sanitizeRemoteUrl(remoteUrl: string | null): string | null {
  if (!remoteUrl) return null

  try {
    const parsed = new URL(remoteUrl)
    parsed.username = ''
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return remoteUrl.replace(/^([a-z][a-z\d+.-]*:\/\/)[^/@]+@/i, '$1')
  }
}

export function unavailableStatus(
  repositoryId: string,
  error: 'timeout' | 'unavailable',
): GitStatusSummary {
  return {
    repositoryId,
    available: false,
    branch: null,
    detached: false,
    head: null,
    workingTree: null,
    originUrl: null,
    upstream: null,
    error,
  }
}

async function runOptional(
  adapter: GitAdapter,
  repositoryPath: string,
  args: readonly string[],
): Promise<GitCommandResult | null> {
  try {
    return await adapter.run(repositoryPath, args)
  } catch (error) {
    if (error instanceof GitCommandError && error.reason === 'command-failed') return null
    throw error
  }
}

function parseHead(output: string): GitHeadSummary | null {
  const [sha, shortSha, subject, committedAt] = output.trimEnd().split('\0')
  if (!sha || !shortSha || committedAt === undefined) return null
  return { sha, shortSha, subject: subject ?? '', committedAt }
}

function cleanOutput(output: string | undefined): string {
  return output?.trim() ?? ''
}
