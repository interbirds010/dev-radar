import { execFile } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProjectSummary } from '@dev-radar/shared'
import { createGitAdapter } from './git-adapter.js'
import { createSafeGitPushService } from './safe-git-push.js'

const runFile = promisify(execFile)
const temporaryRepositories: string[] = []

afterEach(async () => {
  for (const repository of temporaryRepositories.splice(0)) {
    if (!resolve(repository).startsWith(resolve(tmpdir(), 'dev-radar-push-'))) throw new Error('Unsafe temporary cleanup target')
    await rm(repository, { recursive: true, force: true })
  }
})

interface Fixture {
  root: string
  remote: string
  local: string
  peer: string
  project: ProjectSummary
}

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'dev-radar-push-'))
  temporaryRepositories.push(root)
  const remote = join(root, 'remote.git')
  const seed = join(root, 'seed')
  const local = join(root, 'local')
  const peer = join(root, 'peer')
  await runGit(root, ['init', '--bare', remote])
  await runGit(root, ['init', '-b', 'main', seed])
  await identity(seed)
  await commit(seed, 'Initial', 'value.txt', 'initial\n')
  await runGit(seed, ['remote', 'add', 'origin', remote])
  await runGit(seed, ['push', '-u', 'origin', 'main'])
  await runGit(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  await runGit(root, ['clone', remote, local])
  await runGit(root, ['clone', remote, peer])
  await identity(local)
  await identity(peer)
  return { root, remote, local, peer, project: { id: 'repo_push', name: 'Disposable Push', path: local } }
}

async function runGit(path: string, args: string[]): Promise<string> {
  const result = await runFile('git', ['-C', path, ...args], { encoding: 'utf8', windowsHide: true })
  return result.stdout.trim()
}

async function identity(path: string): Promise<void> {
  await runGit(path, ['config', 'user.name', 'DevRadar Test'])
  await runGit(path, ['config', 'user.email', 'devradar@example.test'])
}

async function commit(path: string, subject: string, file: string, content: string): Promise<string> {
  await writeFile(join(path, file), content, 'utf8')
  await runGit(path, ['add', '--', file])
  await runGit(path, ['commit', '-m', subject])
  return runGit(path, ['rev-parse', 'HEAD'])
}

function service() {
  return createSafeGitPushService(createGitAdapter({ timeoutMs: 8_000 }))
}

describe('safe Git push integration', { timeout: 30_000 }, () => {
  it('previews commit metadata and performs a normal fast-forward push', async () => {
    const item = await fixture()
    const head = await commit(item.local, 'Local ahead', 'ahead.txt', 'ahead\n')
    const push = service()
    const preview = await push.preview(item.project)
    expect(preview).toMatchObject({
      projectName: 'Disposable Push', branch: 'main', currentHeadSha: head,
      upstream: 'origin/main', ahead: 1, behind: 0, canPush: true, blocker: null,
    })
    expect(preview.commitsToPush).toHaveLength(1)
    expect(preview.commitsToPush[0]).toMatchObject({ sha: head, subject: 'Local ahead' })
    expect(JSON.stringify(preview)).not.toMatch(/diff|source|remote\.git|dev-radar-push-/i)

    const result = await push.execute(item.project, preview.currentHeadSha, preview.remoteHeadSha)
    expect(result).toMatchObject({ ok: true, localHeadSha: head, remoteHeadSha: head, upstream: 'origin/main' })
    expect(await runGit(item.remote, ['rev-parse', 'refs/heads/main'])).toBe(head)
    expect(JSON.stringify(result)).not.toMatch(/stderr|command|path|remote\.git/i)
  })

  it('pushes a locally-created revert commit without rewriting history', async () => {
    const item = await fixture()
    const target = await commit(item.local, 'Change to undo', 'value.txt', 'changed\n')
    await runGit(item.local, ['push', 'origin', 'main'])
    await runGit(item.local, ['revert', '--no-edit', target])
    const head = await runGit(item.local, ['rev-parse', 'HEAD'])
    const push = service()
    const preview = await push.preview(item.project)
    expect(preview.commitsToPush[0]).toMatchObject({ sha: head, subject: 'Revert "Change to undo"' })
    await push.execute(item.project, preview.currentHeadSha, preview.remoteHeadSha)
    expect(await runGit(item.remote, ['rev-list', '--count', 'main'])).toBe('3')
  })

  it('blocks a local race after preview', async () => {
    const item = await fixture()
    await commit(item.local, 'Ahead', 'ahead.txt', 'ahead\n')
    const push = service()
    const preview = await push.preview(item.project)
    await commit(item.local, 'Race', 'race.txt', 'race\n')
    await expect(push.execute(item.project, preview.currentHeadSha, preview.remoteHeadSha))
      .rejects.toMatchObject({ code: 'repository_changed' })
  })

  it('blocks a remote race after preview without fetching or merging', async () => {
    const item = await fixture()
    await commit(item.local, 'Local ahead', 'local.txt', 'local\n')
    const push = service()
    const preview = await push.preview(item.project)
    const remoteRaceHead = await commit(item.peer, 'Remote race', 'remote.txt', 'remote\n')
    await runGit(item.peer, ['push', 'origin', 'main'])
    await expect(push.execute(item.project, preview.currentHeadSha, preview.remoteHeadSha))
      .rejects.toMatchObject({ code: 'remote_changed' })
    expect(await runGit(item.remote, ['rev-parse', 'main'])).toBe(remoteRaceHead)
  })

  it('blocks behind and diverged states when the fresh remote commit is locally known', async () => {
    const behind = await fixture()
    await commit(behind.peer, 'Remote ahead', 'remote.txt', 'remote\n')
    await runGit(behind.peer, ['push', 'origin', 'main'])
    await runGit(behind.local, ['fetch', 'origin'])
    await expect(service().preview(behind.project)).resolves.toMatchObject({ canPush: false, blocker: 'local_behind', ahead: 0, behind: 1 })

    const diverged = await fixture()
    await commit(diverged.local, 'Local ahead', 'local.txt', 'local\n')
    await commit(diverged.peer, 'Remote ahead', 'remote.txt', 'remote\n')
    await runGit(diverged.peer, ['push', 'origin', 'main'])
    await runGit(diverged.local, ['fetch', 'origin'])
    await expect(service().preview(diverged.project)).resolves.toMatchObject({ canPush: false, blocker: 'local_behind', ahead: 1, behind: 1 })
  }, 20_000)

  it('blocks missing upstream, missing remote branch, detached HEAD, dirty trees and operations', async () => {
    const noUpstream = await fixture()
    await runGit(noUpstream.local, ['branch', '--unset-upstream'])
    await expect(service().preview(noUpstream.project)).rejects.toMatchObject({ code: 'upstream_missing' })

    const missingBranch = await fixture()
    await runGit(missingBranch.remote, ['update-ref', '-d', 'refs/heads/main'])
    await expect(service().preview(missingBranch.project)).rejects.toMatchObject({ code: 'remote_branch_missing' })

    const detached = await fixture()
    await runGit(detached.local, ['checkout', '--detach'])
    await expect(service().preview(detached.project)).rejects.toMatchObject({ code: 'detached_head' })

    const dirty = await fixture()
    await commit(dirty.local, 'Ahead', 'ahead.txt', 'ahead\n')
    await writeFile(join(dirty.local, 'dirty.txt'), 'dirty\n', 'utf8')
    await expect(service().preview(dirty.project)).resolves.toMatchObject({ canPush: false, blocker: 'dirty_working_tree' })

    const operation = await fixture()
    await commit(operation.local, 'Ahead', 'ahead.txt', 'ahead\n')
    await writeFile(join(operation.local, '.git', 'REVERT_HEAD'), `${await runGit(operation.local, ['rev-parse', 'HEAD'])}\n`, 'utf8')
    await expect(service().preview(operation.project)).resolves.toMatchObject({ canPush: false, blocker: 'operation_in_progress' })
  }, 30_000)

  it('requires an eligible preview and uses only a server-derived normal push target', async () => {
    const item = await fixture()
    const head = await commit(item.local, 'Ahead', 'ahead.txt', 'ahead\n')
    const calls: string[][] = []
    const base = createGitAdapter({ timeoutMs: 8_000 })
    const audited = { run: async (path: string, args: readonly string[]) => { calls.push([...args]); return base.run(path, args) } }
    const push = createSafeGitPushService(audited)
    await expect(push.execute(item.project, head, 'a'.repeat(40))).rejects.toMatchObject({ code: 'preview_required' })
    const preview = await push.preview(item.project)
    await push.execute(item.project, preview.currentHeadSha, preview.remoteHeadSha)
    expect(calls.find(args => args[0] === 'push')).toEqual(['push', '--porcelain', '--', 'origin', 'HEAD:refs/heads/main'])
    const flattened = calls.flat()
    for (const forbidden of ['--force', '--force-with-lease', '--delete', '--mirror', '--all', '--set-upstream', 'pull', 'rebase', 'reset', 'checkout', 'stash']) {
      expect(flattened).not.toContain(forbidden)
    }
  }, 20_000)

  it('surfaces a branch protection or hook rejection safely without retrying', async () => {
    const item = await fixture()
    const remoteBefore = await runGit(item.remote, ['rev-parse', 'main'])
    await commit(item.local, 'Rejected ahead', 'ahead.txt', 'ahead\n')
    const hook = join(item.remote, 'hooks', 'pre-receive')
    await writeFile(hook, '#!/bin/sh\nexit 1\n', 'utf8')
    await chmod(hook, 0o755)
    const calls: string[][] = []
    const base = createGitAdapter({ timeoutMs: 8_000 })
    const push = createSafeGitPushService({ run: async (path, args) => { calls.push([...args]); return base.run(path, args) } })
    const preview = await push.preview(item.project)
    await expect(push.execute(item.project, preview.currentHeadSha, preview.remoteHeadSha))
      .rejects.toMatchObject({ code: 'push_failed', safeMessage: expect.not.stringMatching(/hook|stderr|remote\.git/i) })
    expect(calls.filter(args => args[0] === 'push')).toHaveLength(1)
    expect(await runGit(item.remote, ['rev-parse', 'main'])).toBe(remoteBefore)
  })

  it('rejects an unsafe configured remote helper before contacting it', async () => {
    const item = await fixture()
    await runGit(item.local, ['remote', 'set-url', 'origin', 'ext::malicious-helper'])
    const calls: string[][] = []
    const base = createGitAdapter({ timeoutMs: 8_000 })
    const push = createSafeGitPushService({ run: async (path, args) => { calls.push([...args]); return base.run(path, args) } })
    await expect(push.preview(item.project)).rejects.toMatchObject({ code: 'remote_unavailable' })
    expect(calls.some(args => args[0] === 'ls-remote' || args[0] === 'push')).toBe(false)
  })
})
