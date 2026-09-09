import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { GitHeadSummary, GitPushBlocker, GitPushPreview, GitPushSuccess, ProjectSummary } from '@dev-radar/shared'
import { GitCommandError, type GitAdapter, type GitCommandResult } from './git-adapter.js'
import { parsePorcelainStatus } from './git-inspector.js'
import { createRepositoryWriteLock, type RepositoryWriteLock } from './repository-write-lock.js'

const fullCommitShaPattern = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i
const previewLifetimeMs = 5 * 60_000

export type SafeGitPushErrorCode =
  | 'invalid_commit_sha'
  | 'git_unavailable'
  | 'detached_head'
  | 'dirty_working_tree'
  | 'git_conflict'
  | 'operation_in_progress'
  | 'upstream_missing'
  | 'remote_unavailable'
  | 'remote_branch_missing'
  | 'nothing_to_push'
  | 'local_behind'
  | 'push_not_fast_forward'
  | 'preview_required'
  | 'repository_changed'
  | 'remote_changed'
  | 'push_unavailable'
  | 'push_failed'

export class SafeGitPushError extends Error {
  constructor(readonly code: SafeGitPushErrorCode, readonly safeMessage: string) {
    super(code)
  }
}

export interface SafeGitPushService {
  preview(project: ProjectSummary): Promise<GitPushPreview>
  execute(project: ProjectSummary, expectedHeadSha: string, expectedRemoteHeadSha: string): Promise<GitPushSuccess>
}

interface PushTarget {
  branch: string
  remote: string
  remoteRef: string
  upstream: string
}

interface PushState {
  target: PushTarget
  headSha: string
  clean: boolean
  conflicted: number
  operationInProgress: boolean
  remoteHeadSha: string
  ahead: number
  behind: number
  fastForward: boolean
  commits: GitHeadSummary[]
}

interface PreviewBinding extends PushTarget {
  headSha: string
  remoteHeadSha: string
  expiresAt: number
}

export function createSafeGitPushService(
  git: GitAdapter,
  writeLock: RepositoryWriteLock = createRepositoryWriteLock(),
  now: () => number = Date.now,
): SafeGitPushService {
  const previews = new Map<string, PreviewBinding>()

  async function preview(project: ProjectSummary): Promise<GitPushPreview> {
    const state = await inspect(git, project)
    const blocker = stateBlocker(state)
    const response: GitPushPreview = {
      projectId: project.id,
      projectName: project.name,
      branch: state.target.branch,
      currentHeadSha: state.headSha,
      currentHeadShortSha: state.headSha.slice(0, 7),
      upstream: state.target.upstream,
      remoteHeadSha: state.remoteHeadSha,
      remoteHeadShortSha: state.remoteHeadSha.slice(0, 7),
      ahead: state.ahead,
      behind: state.behind,
      commitsToPush: state.commits,
      canPush: blocker === null,
      blocker,
    }
    if (response.canPush) {
      previews.set(project.id, {
        ...state.target,
        headSha: state.headSha,
        remoteHeadSha: state.remoteHeadSha,
        expiresAt: now() + previewLifetimeMs,
      })
    } else {
      previews.delete(project.id)
    }
    return response
  }

  async function execute(project: ProjectSummary, expectedHeadSha: string, expectedRemoteHeadSha: string): Promise<GitPushSuccess> {
    validateSha(expectedHeadSha)
    validateSha(expectedRemoteHeadSha)
    return writeLock.run(project.id, async () => {
      const binding = previews.get(project.id)
      previews.delete(project.id)
      if (!binding || binding.expiresAt < now()
        || binding.headSha !== expectedHeadSha || binding.remoteHeadSha !== expectedRemoteHeadSha) {
        throw error('preview_required')
      }

      const state = await inspect(git, project, {
        expectedHeadSha,
        expectedRemoteHeadSha,
        expectedTarget: binding,
      })
      const blocker = stateBlocker(state)
      if (blocker) throw error(blocker)

      try {
        await git.run(project.path, ['push', '--porcelain', '--', state.target.remote, `HEAD:${state.target.remoteRef}`])
      } catch {
        throw error('push_failed')
      }

      const remoteHeadSha = await readRemoteHead(git, project.path, state.target)
      if (remoteHeadSha !== state.headSha) throw error('push_unavailable')
      return {
        ok: true,
        projectId: project.id,
        branch: state.target.branch,
        upstream: state.target.upstream,
        localHeadSha: state.headSha,
        localHeadShortSha: state.headSha.slice(0, 7),
        remoteHeadSha,
        remoteHeadShortSha: remoteHeadSha.slice(0, 7),
      }
    })
  }

  return { preview, execute }
}

async function inspect(git: GitAdapter, project: ProjectSummary, expected?: {
  expectedHeadSha: string
  expectedRemoteHeadSha: string
  expectedTarget: PushTarget
}): Promise<PushState> {
  try {
    const [status, head, branch, operationInProgress] = await Promise.all([
      git.run(project.path, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']),
      git.run(project.path, ['rev-parse', '--verify', 'HEAD']),
      optional(git, project.path, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      hasOperation(git, project.path),
    ])
    const headSha = head.stdout.trim()
    validateSha(headSha)
    if (expected && headSha !== expected.expectedHeadSha) throw error('repository_changed')
    const branchName = branch?.stdout.trim()
    if (!branchName) throw error('detached_head')
    await validateBranch(git, project.path, branchName)
    const target = await resolveTarget(git, project.path, branchName)
    if (expected && !sameTarget(target, expected.expectedTarget)) throw error('repository_changed')
    const remoteHeadSha = await readRemoteHead(git, project.path, target)
    if (expected && remoteHeadSha !== expected.expectedRemoteHeadSha) throw error('remote_changed')
    await ensureCommitExists(git, project.path, remoteHeadSha)
    const divergence = await git.run(project.path, ['rev-list', '--left-right', '--count', `HEAD...${remoteHeadSha}`])
    const counts = divergence.stdout.trim().split(/\s+/).map(Number)
    if (counts.length !== 2 || counts.some(value => !Number.isSafeInteger(value) || value < 0)) throw error('git_unavailable')
    const [ahead, behind] = counts as [number, number]
    const fastForward = await isAncestor(git, project.path, remoteHeadSha, headSha)
    const tree = parsePorcelainStatus(status.stdout)
    return {
      target,
      headSha,
      clean: tree.clean,
      conflicted: tree.conflicted,
      operationInProgress,
      remoteHeadSha,
      ahead,
      behind,
      fastForward,
      commits: ahead > 0 && fastForward ? await readCommits(git, project.path, remoteHeadSha) : [],
    }
  } catch (caught) {
    if (caught instanceof SafeGitPushError) throw caught
    throw error('git_unavailable')
  }
}

async function resolveTarget(git: GitAdapter, repositoryPath: string, branch: string): Promise<PushTarget> {
  const [remoteResult, mergeResult, remotesResult] = await Promise.all([
    optional(git, repositoryPath, ['config', '--get', `branch.${branch}.remote`]),
    optional(git, repositoryPath, ['config', '--get', `branch.${branch}.merge`]),
    git.run(repositoryPath, ['remote']),
  ])
  const remote = remoteResult?.stdout.trim() || ''
  const remoteRef = mergeResult?.stdout.trim() || ''
  if (!remote || !remoteRef) throw error('upstream_missing')
  if (!remotesResult.stdout.split(/\r?\n/).includes(remote)) throw error('upstream_missing')
  if (!remoteRef.startsWith('refs/heads/')) throw error('upstream_missing')
  try { await git.run(repositoryPath, ['check-ref-format', remoteRef]) }
  catch { throw error('upstream_missing') }
  const remoteUrl = await optional(git, repositoryPath, ['remote', 'get-url', '--push', '--', remote])
  if (!remoteUrl || !safeRemoteUrl(remoteUrl.stdout.trim())) throw error('remote_unavailable')
  return { branch, remote, remoteRef, upstream: `${remote}/${remoteRef.slice('refs/heads/'.length)}` }
}

async function readRemoteHead(git: GitAdapter, repositoryPath: string, target: PushTarget): Promise<string> {
  let result: GitCommandResult
  try {
    result = await git.run(repositoryPath, ['ls-remote', '--exit-code', '--heads', '--', target.remote, target.remoteRef])
  } catch (caught) {
    if (caught instanceof GitCommandError && caught.exitCode === 2) throw error('remote_branch_missing')
    throw error('remote_unavailable')
  }
  const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean)
  if (lines.length !== 1) throw error('remote_unavailable')
  const [sha, ref] = lines[0]!.split(/\s+/)
  if (!sha || ref !== target.remoteRef) throw error('remote_unavailable')
  validateSha(sha)
  return sha
}

async function ensureCommitExists(git: GitAdapter, repositoryPath: string, sha: string): Promise<void> {
  try { await git.run(repositoryPath, ['cat-file', '-e', `${sha}^{commit}`]) }
  catch { throw error('remote_unavailable') }
}

async function isAncestor(git: GitAdapter, repositoryPath: string, ancestor: string, descendant: string): Promise<boolean> {
  try {
    await git.run(repositoryPath, ['merge-base', '--is-ancestor', ancestor, descendant])
    return true
  } catch (caught) {
    if (caught instanceof GitCommandError && caught.exitCode === 1) return false
    throw caught
  }
}

async function readCommits(git: GitAdapter, repositoryPath: string, remoteHeadSha: string): Promise<GitHeadSummary[]> {
  const result = await git.run(repositoryPath, ['log', '--max-count=5', '--format=%H%x00%h%x00%s%x00%cI', `${remoteHeadSha}..HEAD`])
  return result.stdout.trimEnd().split(/\r?\n/).filter(Boolean).map((line) => {
    const [sha, shortSha, subject, committedAt] = line.split('\0')
    if (!sha || !shortSha || subject === undefined || !committedAt) throw error('git_unavailable')
    validateSha(sha)
    return { sha, shortSha, subject, committedAt }
  })
}

async function validateBranch(git: GitAdapter, repositoryPath: string, branch: string): Promise<void> {
  try { await git.run(repositoryPath, ['check-ref-format', '--branch', branch]) }
  catch { throw error('detached_head') }
}

async function hasOperation(git: GitAdapter, repositoryPath: string): Promise<boolean> {
  const markers = ['REVERT_HEAD', 'CHERRY_PICK_HEAD', 'MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_LOG']
  return (await Promise.all(markers.map(marker => gitPathExists(git, repositoryPath, marker)))).some(Boolean)
}

async function gitPathExists(git: GitAdapter, repositoryPath: string, marker: string): Promise<boolean> {
  const result = await git.run(repositoryPath, ['rev-parse', '--git-path', marker])
  const markerPath = resolve(repositoryPath, result.stdout.trim())
  try { await access(markerPath); return true }
  catch { return false }
}

async function optional(git: GitAdapter, repositoryPath: string, args: readonly string[]): Promise<GitCommandResult | null> {
  try { return await git.run(repositoryPath, args) }
  catch (caught) {
    if (caught instanceof GitCommandError && caught.reason === 'command-failed') return null
    throw caught
  }
}

function stateBlocker(state: PushState): GitPushBlocker | null {
  if (state.operationInProgress) return 'operation_in_progress'
  if (state.conflicted > 0) return 'git_conflict'
  if (!state.clean) return 'dirty_working_tree'
  if (state.behind > 0) return 'local_behind'
  if (!state.fastForward) return 'push_not_fast_forward'
  if (state.ahead < 1) return 'nothing_to_push'
  return null
}

function sameTarget(left: PushTarget, right: PushTarget): boolean {
  return left.branch === right.branch && left.remote === right.remote
    && left.remoteRef === right.remoteRef && left.upstream === right.upstream
}

function safeRemoteUrl(value: string): boolean {
  if (!value || /[\0\r\n]/.test(value) || value.startsWith('-') || value.includes('::')) return false
  return /^(?:https?|ssh|git|file):\/\//i.test(value)
    || /^[a-z]:[\\/]/i.test(value)
    || /^\\\\/.test(value)
    || /^\//.test(value)
    || /^[^@\s/:]+@[^:\s]+:.+$/.test(value)
}

function validateSha(sha: string): void {
  if (!fullCommitShaPattern.test(sha)) throw error('invalid_commit_sha')
}

function error(code: SafeGitPushErrorCode): SafeGitPushError {
  const messages: Record<SafeGitPushErrorCode, string> = {
    invalid_commit_sha: '올바른 commit SHA가 아닙니다.',
    git_unavailable: 'Git 상태를 확인할 수 없습니다.',
    detached_head: 'Detached HEAD 상태에서는 push할 수 없습니다.',
    dirty_working_tree: 'Working tree가 clean하지 않아 push할 수 없습니다.',
    git_conflict: 'Git conflict가 있어 push할 수 없습니다.',
    operation_in_progress: '다른 Git 작업이 진행 중이어서 push할 수 없습니다.',
    upstream_missing: '현재 branch에 설정된 upstream이 없습니다.',
    remote_unavailable: '원격 branch의 현재 상태를 확인할 수 없습니다.',
    remote_branch_missing: '설정된 원격 branch가 없어 push할 수 없습니다.',
    nothing_to_push: 'GitHub에 반영할 local commit이 없습니다.',
    local_behind: '원격 branch보다 뒤에 있어 push할 수 없습니다.',
    push_not_fast_forward: 'Fast-forward가 확인되지 않아 push를 차단했습니다.',
    preview_required: '유효한 Push Preview가 없습니다. Preview를 다시 확인하세요.',
    repository_changed: 'Preview 이후 repository 또는 upstream이 변경되었습니다.',
    remote_changed: 'Preview 이후 원격 branch 상태가 변경되었습니다.',
    push_unavailable: 'Push 결과를 안전하게 확인할 수 없습니다.',
    push_failed: 'GitHub에 반영하지 못했습니다. 원격 branch 상태가 변경되었거나 push 권한이 없을 수 있습니다.',
  }
  return new SafeGitPushError(code, messages[code])
}
