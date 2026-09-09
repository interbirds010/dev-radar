import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProjectSummary } from '@dev-radar/shared'
import { createGitAdapter, GitCommandError } from './git-adapter.js'
import { createSafeGitRevertService, SafeGitRevertError } from './safe-git-revert.js'

const runFile = promisify(execFile)
const temporaryRepositories: string[] = []

afterEach(async () => {
  for (const repository of temporaryRepositories.splice(0)) {
    if (!resolve(repository).startsWith(resolve(tmpdir(), 'dev-radar-revert-'))) throw new Error('Unsafe temporary cleanup target')
    await rm(repository, { recursive: true, force: true })
  }
})

async function repository(): Promise<{ path: string, project: ProjectSummary }> {
  const path = await mkdtemp(join(tmpdir(), 'dev-radar-revert-'))
  temporaryRepositories.push(path)
  await git(path, ['init', '-b', 'main'])
  await git(path, ['config', 'user.name', 'DevRadar Test'])
  await git(path, ['config', 'user.email', 'devradar@example.test'])
  return { path, project: { id: `repo_${temporaryRepositories.length}`, name: 'Disposable', path } }
}

async function git(path: string, args: string[]): Promise<string> {
  const result = await runFile('git', ['-C', path, ...args], { encoding: 'utf8', windowsHide: true })
  return result.stdout.trim()
}

async function commit(path: string, subject: string, file: string, content: string): Promise<string> {
  await writeFile(join(path, file), content, 'utf8')
  await git(path, ['add', '--', file])
  await git(path, ['commit', '-m', subject])
  return git(path, ['rev-parse', 'HEAD'])
}

function service() {
  return createSafeGitRevertService(createGitAdapter({ timeoutMs: 8_000 }))
}

describe('safe Git revert integration', () => {
  it('previews a valid clean branch commit without reading a diff', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    const preview = await service().preview(fixture.project, target)
    expect(preview).toMatchObject({ projectName: 'Disposable', branch: 'main', targetCommitSha: target, targetCommitSubject: 'B', workingTreeClean: true, conflicted: 0, canRevert: true, blocker: null })
    expect(JSON.stringify(preview)).not.toMatch(/diff|source|path/i)
  })

  it('creates a new default-message revert commit and preserves history', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    const result = await service().execute(fixture.project, target, target)
    expect(result).toMatchObject({ ok: true, revertedCommitSha: target, newCommitSubject: 'Revert "B"' })
    expect(await git(fixture.path, ['rev-list', '--count', 'HEAD'])).toBe('3')
    expect(normalizeLines(await readFile(join(fixture.path, 'value.txt'), 'utf8'))).toBe('A\n')
    expect(JSON.stringify(result)).not.toMatch(/diff|source|path/i)
  })

  it('reverts an older commit while keeping a later commit in history and content', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    const head = await commit(fixture.path, 'C', 'later.txt', 'C\n')
    await service().execute(fixture.project, target, head)
    expect(normalizeLines(await readFile(join(fixture.path, 'value.txt'), 'utf8'))).toBe('A\n')
    expect(normalizeLines(await readFile(join(fixture.path, 'later.txt'), 'utf8'))).toBe('C\n')
    expect(await git(fixture.path, ['log', '--format=%s'])).toContain('C')
  })

  it('blocks execution when HEAD changed after preview', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    const preview = await service().preview(fixture.project, target)
    const changedHead = await commit(fixture.path, 'C', 'later.txt', 'C\n')
    await expect(service().execute(fixture.project, target, preview.currentHeadSha)).rejects.toMatchObject({ code: 'repository_changed' })
    expect(await git(fixture.path, ['rev-parse', 'HEAD'])).toBe(changedHead)
  })

  it('aborts only its own conflicted revert and verifies the original clean state', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'base\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'from B\n')
    const head = await commit(fixture.path, 'C', 'value.txt', 'from C\n')
    await expect(service().execute(fixture.project, target, head)).rejects.toMatchObject({ code: 'revert_conflict_aborted' })
    expect(await git(fixture.path, ['rev-parse', 'HEAD'])).toBe(head)
    expect(await git(fixture.path, ['status', '--porcelain'])).toBe('')
    expect(normalizeLines(await readFile(join(fixture.path, 'value.txt'), 'utf8'))).toBe('from C\n')
  })

  it('returns an explicit risk state when its own conflicted revert cannot be aborted', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'base\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'from B\n')
    const head = await commit(fixture.path, 'C', 'value.txt', 'from C\n')
    const baseAdapter = createGitAdapter({ timeoutMs: 8_000 })
    const abortFailingAdapter = {
      run: async (path: string, args: readonly string[]) => {
        if (args[0] === 'revert' && args[1] === '--abort') throw new GitCommandError('command-failed', 1)
        return baseAdapter.run(path, args)
      },
    }
    await expect(createSafeGitRevertService(abortFailingAdapter).execute(fixture.project, target, head))
      .rejects.toMatchObject({ code: 'revert_abort_failed' })
    await expect(git(fixture.path, ['rev-parse', '--verify', 'REVERT_HEAD'])).resolves.toBe(target)
  })

  it('serializes concurrent writes so only the first expected HEAD can succeed', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    const revert = service()
    const results = await Promise.allSettled([
      revert.execute(fixture.project, target, target),
      revert.execute(fixture.project, target, target),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ code: 'repository_changed' })
    expect(await git(fixture.path, ['rev-list', '--count', 'HEAD'])).toBe('3')
  })

  it.each([
    ['modified', async (path: string) => writeFile(join(path, 'value.txt'), 'dirty\n')],
    ['staged', async (path: string) => { await writeFile(join(path, 'value.txt'), 'staged\n'); await git(path, ['add', 'value.txt']) }],
    ['untracked', async (path: string) => writeFile(join(path, 'new.txt'), 'new\n')],
  ])('blocks a %s working tree in preview and execute', async (_name, change) => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    await change(fixture.path)
    const revert = service()
    expect(await revert.preview(fixture.project, target)).toMatchObject({ canRevert: false, blocker: 'dirty_working_tree' })
    await expect(revert.execute(fixture.project, target, target)).rejects.toMatchObject({ code: 'dirty_working_tree' })
  })

  it('blocks detached HEAD and an existing Git operation', async () => {
    const detachedFixture = await repository()
    const detachedTarget = await commit(detachedFixture.path, 'A', 'value.txt', 'A\n')
    await git(detachedFixture.path, ['checkout', '--detach', detachedTarget])
    expect(await service().preview(detachedFixture.project, detachedTarget)).toMatchObject({ canRevert: false, blocker: 'detached_head' })

    const operationFixture = await repository()
    const operationTarget = await commit(operationFixture.path, 'A', 'value.txt', 'A\n')
    await writeFile(join(operationFixture.path, '.git', 'REVERT_HEAD'), `${operationTarget}\n`, 'utf8')
    expect(await service().preview(operationFixture.project, operationTarget)).toMatchObject({ canRevert: false, blocker: 'operation_in_progress' })
  })

  it('blocks a pre-existing conflicted index without trying to resolve it', async () => {
    const fixture = await repository()
    const base = await commit(fixture.path, 'base', 'value.txt', 'base\n')
    await git(fixture.path, ['checkout', '-b', 'other', base])
    await commit(fixture.path, 'other', 'value.txt', 'other\n')
    await git(fixture.path, ['checkout', 'main'])
    const target = await commit(fixture.path, 'main', 'value.txt', 'main\n')
    await expect(git(fixture.path, ['merge', 'other'])).rejects.toBeDefined()
    await rm(join(fixture.path, '.git', 'MERGE_HEAD'))
    expect(await service().preview(fixture.project, target)).toMatchObject({ canRevert: false, blocker: 'git_conflict', conflicted: 1 })
  })

  it('rejects malformed, missing, non-ancestor, old and merge commit targets', async () => {
    const fixture = await repository()
    const first = await commit(fixture.path, 'A', 'value.txt', 'A\n')
    await expect(service().preview(fixture.project, '-n')).rejects.toMatchObject({ code: 'invalid_commit_sha' })
    await expect(service().preview(fixture.project, 'f'.repeat(40))).rejects.toMatchObject({ code: 'target_not_found' })
    for (let index = 0; index < 6; index += 1) await commit(fixture.path, `later-${index}`, `later-${index}.txt`, String(index))
    await expect(service().preview(fixture.project, first)).rejects.toMatchObject({ code: 'target_not_recent' })

    const branchFixture = await repository()
    const base = await commit(branchFixture.path, 'base', 'base.txt', 'base')
    await git(branchFixture.path, ['checkout', '-b', 'other'])
    const other = await commit(branchFixture.path, 'other', 'other.txt', 'other')
    await git(branchFixture.path, ['checkout', 'main'])
    await expect(service().preview(branchFixture.project, other)).rejects.toMatchObject({ code: 'target_not_ancestor' })

    await git(branchFixture.path, ['checkout', '-b', 'feature', base])
    await commit(branchFixture.path, 'feature', 'feature.txt', 'feature')
    await git(branchFixture.path, ['checkout', 'main'])
    await commit(branchFixture.path, 'main work', 'main.txt', 'main')
    await git(branchFixture.path, ['merge', '--no-ff', 'feature', '-m', 'merge feature'])
    const merge = await git(branchFixture.path, ['rev-parse', 'HEAD'])
    await expect(service().preview(branchFixture.project, merge)).rejects.toMatchObject({ code: 'merge_commit_unsupported' })
  }, 15_000)

  it('returns a safe Git unavailable error for an inaccessible repository', async () => {
    const missing: ProjectSummary = { id: 'missing', name: 'Missing', path: join(tmpdir(), `dev-radar-missing-${Date.now()}`) }
    await expect(service().preview(missing, 'a'.repeat(40))).rejects.toMatchObject({ code: 'git_unavailable', safeMessage: 'Git 상태를 확인할 수 없습니다.' })
  })

  it('never uses push, force, reset, rebase, checkout, stash or client-shaped options', async () => {
    const fixture = await repository()
    await commit(fixture.path, 'A', 'value.txt', 'A\n')
    const target = await commit(fixture.path, 'B', 'value.txt', 'B\n')
    const calls: string[][] = []
    const baseAdapter = createGitAdapter({ timeoutMs: 8_000 })
    const audited = { run: async (path: string, args: readonly string[]) => { calls.push([...args]); return baseAdapter.run(path, args) } }
    await createSafeGitRevertService(audited).execute(fixture.project, target, target)
    const flattened = calls.flat()
    expect(flattened).not.toEqual(expect.arrayContaining(['push', '--force', 'reset', 'rebase', 'checkout', 'stash', 'cherry-pick']))
    const revertCall = calls.find(args => args[0] === 'revert')
    expect(revertCall).toEqual(['revert', '--no-edit', target])
    expect(fullSha(revertCall![2]!)).toBe(true)
  })
})

function fullSha(value: string): boolean {
  return /^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(value)
}

function normalizeLines(value: string): string {
  return value.replace(/\r\n/g, '\n')
}
