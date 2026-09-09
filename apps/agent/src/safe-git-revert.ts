import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { GitHeadSummary, GitRevertBlocker, GitRevertPreview, GitRevertSuccess, GitUpstreamSummary, ProjectSummary } from '@dev-radar/shared'
import { GitCommandError, type GitAdapter, type GitCommandResult } from './git-adapter.js'
import { parsePorcelainStatus } from './git-inspector.js'

const fullCommitShaPattern = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i
const recentCommitLimit = 5

export type SafeGitRevertErrorCode =
  | 'invalid_commit_sha'
  | 'git_unavailable'
  | 'target_not_found'
  | 'target_not_recent'
  | 'target_not_ancestor'
  | 'merge_commit_unsupported'
  | 'dirty_working_tree'
  | 'git_conflict'
  | 'detached_head'
  | 'operation_in_progress'
  | 'repository_changed'
  | 'revert_failed'
  | 'revert_conflict_aborted'
  | 'revert_abort_failed'

export class SafeGitRevertError extends Error {
  constructor(readonly code: SafeGitRevertErrorCode, readonly safeMessage: string) {
    super(code)
  }
}

export interface SafeGitRevertService {
  preview(project: ProjectSummary, targetCommitSha: string): Promise<GitRevertPreview>
  execute(project: ProjectSummary, targetCommitSha: string, expectedHeadSha: string): Promise<GitRevertSuccess>
}

interface RepositoryState {
  branch: string | null
  headSha: string
  headShortSha: string
  clean: boolean
  conflicted: number
  upstream: GitUpstreamSummary | null
  operationInProgress: boolean
}

interface SafeGitRevertAdapter {
  inspect(project: ProjectSummary): Promise<RepositoryState>
  target(project: ProjectSummary, sha: string, headSha: string): Promise<GitHeadSummary>
  revert(project: ProjectSummary, sha: string): Promise<void>
  hasRevertOperation(project: ProjectSummary): Promise<boolean>
  abortRevert(project: ProjectSummary): Promise<void>
}

export function createSafeGitRevertService(git: GitAdapter): SafeGitRevertService {
  const adapter = createSafeGitRevertAdapter(git)
  const locks = new Map<string, Promise<unknown>>()

  async function preview(project: ProjectSummary, targetCommitSha: string): Promise<GitRevertPreview> {
    validateSha(targetCommitSha)
    const state = await adapter.inspect(project)
    const target = await adapter.target(project, targetCommitSha, state.headSha)
    const blocker = stateBlocker(state)
    return {
      projectId: project.id,
      projectName: project.name,
      branch: state.branch ?? '',
      currentHeadSha: state.headSha,
      currentHeadShortSha: state.headShortSha,
      targetCommitSha: target.sha,
      targetCommitShortSha: target.shortSha,
      targetCommitSubject: target.subject,
      targetCommitCommittedAt: target.committedAt,
      workingTreeClean: state.clean,
      conflicted: state.conflicted,
      upstream: state.upstream,
      canRevert: blocker === null,
      blocker,
    }
  }

  async function execute(project: ProjectSummary, targetCommitSha: string, expectedHeadSha: string): Promise<GitRevertSuccess> {
    validateSha(targetCommitSha)
    validateSha(expectedHeadSha)
    return serialize(project.id, locks, async () => {
      const state = await adapter.inspect(project)
      if (state.headSha !== expectedHeadSha) throw error('repository_changed')
      const target = await adapter.target(project, targetCommitSha, state.headSha)
      const blocker = stateBlocker(state)
      if (blocker) throw error(blocker)

      try {
        await adapter.revert(project, target.sha)
      } catch {
        let revertOperation: boolean
        try { revertOperation = await adapter.hasRevertOperation(project) }
        catch { throw error('revert_abort_failed') }
        if (revertOperation) {
          try {
            await adapter.abortRevert(project)
            const restored = await adapter.inspect(project)
            if (restored.headSha !== expectedHeadSha || !restored.clean || restored.operationInProgress) throw new Error('not restored')
          } catch { throw error('revert_abort_failed') }
          throw error('revert_conflict_aborted')
        }
        throw error('revert_failed')
      }

      const completed = await adapter.inspect(project)
      if (completed.headSha === expectedHeadSha || !completed.clean || completed.operationInProgress) throw error('revert_failed')
      const newHead = await readCommit(git, project.path, completed.headSha)
      return {
        ok: true,
        revertedCommitSha: target.sha,
        newHeadSha: newHead.sha,
        newHeadShortSha: newHead.shortSha,
        newCommitSubject: newHead.subject,
      }
    })
  }

  return { preview, execute }
}

function createSafeGitRevertAdapter(git: GitAdapter): SafeGitRevertAdapter {
  return {
    async inspect(project) {
      try {
        const [status, head, branch, operationInProgress] = await Promise.all([
          git.run(project.path, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']),
          git.run(project.path, ['rev-parse', '--verify', 'HEAD']),
          optional(git, project.path, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
          hasOperation(git, project.path),
        ])
        const headSha = head.stdout.trim()
        validateSha(headSha)
        const tree = parsePorcelainStatus(status.stdout)
        const upstreamResult = await optional(git, project.path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
        const upstreamName = upstreamResult?.stdout.trim() || null
        const divergence = upstreamName ? await optional(git, project.path, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']) : null
        const [ahead = 0, behind = 0] = divergence?.stdout.trim().split(/\s+/).map(Number) ?? []
        return {
          branch: branch?.stdout.trim() || null,
          headSha,
          headShortSha: headSha.slice(0, 7),
          clean: tree.clean,
          conflicted: tree.conflicted,
          upstream: upstreamName ? { name: upstreamName, ahead: ahead || 0, behind: behind || 0 } : null,
          operationInProgress,
        }
      } catch (caught) {
        if (caught instanceof SafeGitRevertError) throw caught
        throw error('git_unavailable')
      }
    },
    async target(project, sha, headSha) {
      let commit: GitHeadSummary
      try { commit = await readCommit(git, project.path, sha) }
      catch { throw error('target_not_found') }
      try { await git.run(project.path, ['merge-base', '--is-ancestor', commit.sha, headSha]) }
      catch (caught) {
        if (caught instanceof GitCommandError && caught.exitCode === 1) throw error('target_not_ancestor')
        throw error('git_unavailable')
      }
      try {
        const recent = await git.run(project.path, ['log', `--max-count=${recentCommitLimit}`, '--format=%H'])
        if (!recent.stdout.split(/\r?\n/).includes(commit.sha)) throw error('target_not_recent')
        const parents = await git.run(project.path, ['rev-list', '--parents', '-n', '1', commit.sha])
        if (parents.stdout.trim().split(/\s+/).length > 2) throw error('merge_commit_unsupported')
      } catch (caught) {
        if (caught instanceof SafeGitRevertError) throw caught
        throw error('git_unavailable')
      }
      return commit
    },
    async revert(project, sha) { await git.run(project.path, ['revert', '--no-edit', sha]) },
    hasRevertOperation: project => gitPathExists(git, project.path, 'REVERT_HEAD'),
    async abortRevert(project) { await git.run(project.path, ['revert', '--abort']) },
  }
}

async function readCommit(git: GitAdapter, repositoryPath: string, sha: string): Promise<GitHeadSummary> {
  const result = await git.run(repositoryPath, ['show', '-s', '--format=%H%x00%h%x00%s%x00%cI', sha])
  const [fullSha, shortSha, subject, committedAt] = result.stdout.trimEnd().split('\0')
  if (!fullSha || !shortSha || subject === undefined || !committedAt) throw error('target_not_found')
  validateSha(fullSha)
  return { sha: fullSha, shortSha, subject, committedAt }
}

async function hasOperation(git: GitAdapter, repositoryPath: string): Promise<boolean> {
  const markers = ['REVERT_HEAD', 'CHERRY_PICK_HEAD', 'MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_LOG']
  const states = await Promise.all(markers.map(marker => gitPathExists(git, repositoryPath, marker)))
  return states.some(Boolean)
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

function stateBlocker(state: RepositoryState): GitRevertBlocker | null {
  if (state.operationInProgress) return 'operation_in_progress'
  if (!state.branch) return 'detached_head'
  if (state.conflicted > 0) return 'git_conflict'
  if (!state.clean) return 'dirty_working_tree'
  return null
}

function validateSha(sha: string): void {
  if (!fullCommitShaPattern.test(sha)) throw error('invalid_commit_sha')
}

function error(code: SafeGitRevertErrorCode): SafeGitRevertError {
  const messages: Record<SafeGitRevertErrorCode, string> = {
    invalid_commit_sha: '올바른 commit SHA가 아닙니다.',
    git_unavailable: 'Git 상태를 확인할 수 없습니다.',
    target_not_found: '선택한 commit을 찾을 수 없습니다.',
    target_not_recent: '최근 Git 활동에서 선택할 수 없는 commit입니다.',
    target_not_ancestor: '현재 branch history에 포함되지 않은 commit입니다.',
    merge_commit_unsupported: 'Merge commit 되돌리기는 지원하지 않습니다.',
    dirty_working_tree: 'Working tree가 clean하지 않아 되돌릴 수 없습니다.',
    git_conflict: 'Git conflict가 있어 되돌릴 수 없습니다.',
    detached_head: 'Detached HEAD 상태에서는 되돌릴 수 없습니다.',
    operation_in_progress: '다른 Git 작업이 진행 중이어서 되돌릴 수 없습니다.',
    repository_changed: 'Preview 이후 repository HEAD가 변경되었습니다.',
    revert_failed: '새 revert commit을 생성하지 못했습니다.',
    revert_conflict_aborted: '충돌이 발생해 revert를 중단하고 원래 상태로 복구했습니다.',
    revert_abort_failed: 'Revert 중단 후 repository 복구를 확인하지 못했습니다. 직접 Git 상태를 확인하세요.',
  }
  return new SafeGitRevertError(code, messages[code])
}

async function serialize<T>(projectId: string, locks: Map<string, Promise<unknown>>, operation: () => Promise<T>): Promise<T> {
  const previous = locks.get(projectId) ?? Promise.resolve()
  const current = previous.catch(() => undefined).then(operation)
  locks.set(projectId, current)
  try { return await current }
  finally { if (locks.get(projectId) === current) locks.delete(projectId) }
}
