import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GitStatusSummary, ProjectSummary } from '@dev-radar/shared'
import { createGitAdapter, GitCommandError, type GitAdapter } from './git-adapter.js'
import {
  createGitInspector,
  parsePorcelainStatus,
  sanitizeRemoteUrl,
} from './git-inspector.js'
import { createGitStatusService } from './git-service.js'

const execFileAsync = promisify(execFile)
const temporaryDirectories: string[] = []
const adapter = createGitAdapter({ timeoutMs: 3_000 })

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true }),
  ))
})

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dev-radar-git-'))
  temporaryDirectories.push(directory)
  return directory
}

async function runGit(repositoryPath: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repositoryPath, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    windowsHide: true,
  })
  return stdout.trim()
}

async function createRepository(name = 'repository'): Promise<ProjectSummary> {
  const root = await createTemporaryDirectory()
  const repositoryPath = join(root, name)
  await mkdir(repositoryPath)
  await runGit(repositoryPath, 'init', '-b', 'main')
  await runGit(repositoryPath, 'config', 'user.name', 'DevRadar Test')
  await runGit(repositoryPath, 'config', 'user.email', 'devradar@example.invalid')
  await writeFile(join(repositoryPath, 'README.md'), 'initial\n')
  await runGit(repositoryPath, 'add', 'README.md')
  await runGit(repositoryPath, 'commit', '-m', 'initial commit')
  return { id: `repo_${name}`, name, path: repositoryPath }
}

describe('Git inspector integration', () => {
  it('reads branch, HEAD, a clean tree, and missing remote/upstream', async () => {
    const project = await createRepository()

    const result = await createGitInspector(adapter).inspect(project)

    expect(result.available).toBe(true)
    expect(result.branch).toBe('main')
    expect(result.detached).toBe(false)
    expect(result.head?.subject).toBe('initial commit')
    expect(result.head?.sha).toMatch(/^[a-f\d]{40}$/)
    expect(result.workingTree).toEqual({
      clean: true,
      staged: 0,
      modified: 0,
      untracked: 0,
      conflicted: 0,
      files: [],
    })
    expect(result.originUrl).toBeNull()
    expect(result.upstream).toBeNull()
  })

  it('counts modified, staged, and untracked files', async () => {
    const project = await createRepository()
    await writeFile(join(project.path, 'README.md'), 'modified\n')
    await writeFile(join(project.path, 'staged.txt'), 'staged\n')
    await runGit(project.path, 'add', 'staged.txt')
    await writeFile(join(project.path, 'untracked.txt'), 'untracked\n')

    const result = await createGitInspector(adapter).inspect(project)

    expect(result.workingTree).toEqual({
      clean: false,
      staged: 1,
      modified: 1,
      untracked: 1,
      conflicted: 0,
      files: [
        { path: 'README.md', statuses: ['modified'] },
        { path: 'staged.txt', statuses: ['staged', 'added'] },
        { path: 'untracked.txt', statuses: ['untracked'] },
      ],
    })
  })

  it('supports detached HEAD and unborn branches', async () => {
    const detachedProject = await createRepository('detached')
    await runGit(detachedProject.path, 'checkout', '--detach')
    const detached = await createGitInspector(adapter).inspect(detachedProject)

    const root = await createTemporaryDirectory()
    const unbornPath = join(root, 'unborn')
    await mkdir(unbornPath)
    await runGit(unbornPath, 'init', '-b', 'main')
    const unborn = await createGitInspector(adapter).inspect({
      id: 'repo_unborn',
      name: 'unborn',
      path: unbornPath,
    })

    expect(detached.detached).toBe(true)
    expect(detached.branch).toBeNull()
    expect(detached.head).not.toBeNull()
    expect(unborn.available).toBe(true)
    expect(unborn.branch).toBe('main')
    expect(unborn.head).toBeNull()
  })

  it('reads sanitized origin and local ahead/behind tracking counts', async () => {
    const project = await createRepository('tracking')
    const baseSha = await runGit(project.path, 'rev-parse', 'HEAD')
    await runGit(project.path, 'remote', 'add', 'origin', 'https://user:secret@example.com/team/repo.git?token=hidden')
    await runGit(project.path, 'update-ref', 'refs/remotes/origin/main', baseSha)
    await runGit(project.path, 'branch', '--set-upstream-to', 'origin/main', 'main')
    await writeFile(join(project.path, 'ahead.txt'), 'ahead\n')
    await runGit(project.path, 'add', 'ahead.txt')
    await runGit(project.path, 'commit', '-m', 'ahead commit')

    const ahead = await createGitInspector(adapter).inspect(project)
    expect(ahead.originUrl).toBe('https://example.com/team/repo.git')
    expect(ahead.upstream).toEqual({ name: 'origin/main', ahead: 1, behind: 0 })

    await writeFile(join(project.path, 'remote.txt'), 'remote\n')
    await runGit(project.path, 'add', 'remote.txt')
    await runGit(project.path, 'commit', '-m', 'remote commit')
    const remoteSha = await runGit(project.path, 'rev-parse', 'HEAD')
    await runGit(project.path, 'update-ref', 'refs/remotes/origin/main', remoteSha)
    await runGit(project.path, 'reset', '--hard', 'HEAD~1')

    const behind = await createGitInspector(adapter).inspect(project)
    expect(behind.upstream).toEqual({ name: 'origin/main', ahead: 0, behind: 1 })
  })
})

describe('Git metadata parsing and security', () => {
  it('parses conflicted and renamed porcelain entries without double-counting paths', () => {
    expect(parsePorcelainStatus('UU conflict.txt\0R  renamed.txt\0old.txt\0')).toEqual({
      clean: false,
      staged: 1,
      modified: 0,
      untracked: 0,
      conflicted: 1,
      files: [
        { path: 'conflict.txt', statuses: ['conflicted'] },
        { path: 'renamed.txt', statuses: ['staged'] },
      ],
    })
  })

  it('keeps staged, deleted, modified, and untracked file states repository-relative', () => {
    expect(parsePorcelainStatus('A  added.txt\0 D removed.txt\0MM both.txt\0?? new.txt\0 M C:\\outside.txt\0').files).toEqual([
      { path: 'added.txt', statuses: ['staged', 'added'] },
      { path: 'removed.txt', statuses: ['deleted'] },
      { path: 'both.txt', statuses: ['staged', 'modified'] },
      { path: 'new.txt', statuses: ['untracked'] },
    ])
  })

  it('removes credentials, query, and fragment data from remote URLs', () => {
    expect(sanitizeRemoteUrl('https://user:token@example.com/org/repo.git?key=secret#value'))
      .toBe('https://example.com/org/repo.git')
    expect(sanitizeRemoteUrl('git@github.com:owner/repo.git'))
      .toBe('git@github.com:owner/repo.git')
  })

  it('marks command timeouts unavailable', async () => {
    const timeoutAdapter: GitAdapter = {
      run: async () => { throw new GitCommandError('timeout', null) },
    }
    const result = await createGitInspector(timeoutAdapter).inspect({
      id: 'repo_timeout',
      name: 'timeout',
      path: 'C:\\timeout',
    })

    expect(result.available).toBe(false)
    expect(result.error).toBe('timeout')
  })
})

describe('Git status service', () => {
  it('bounds concurrency, preserves order, caches, and supports forced refresh', async () => {
    let active = 0
    let maxActive = 0
    let calls = 0
    const inspector = {
      inspect: vi.fn(async (project: ProjectSummary): Promise<GitStatusSummary> => {
        calls += 1
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return availableStatus(project.id)
      }),
    }
    const projects = Array.from({ length: 5 }, (_, index) => ({
      id: `repo_${index}`,
      name: 'duplicate-name',
      path: `C:\\repositories\\${index}`,
    }))
    const service = createGitStatusService({ inspector, concurrency: 2, cacheTtlMs: 4_000 })

    const first = await service.inspectProjects(projects)
    const cached = await service.inspectProjects(projects)
    const refreshed = await service.inspectProjects(projects, { force: true })

    expect(maxActive).toBeLessThanOrEqual(2)
    expect(first.statuses.map((status) => status.repositoryId)).toEqual(projects.map((project) => project.id))
    expect(first.cached).toBe(false)
    expect(cached.cached).toBe(true)
    expect(refreshed.cached).toBe(false)
    expect(calls).toBe(10)
  })

  it('isolates one repository failure from the batch', async () => {
    const service = createGitStatusService({
      inspector: {
        inspect: async (project) => {
          if (project.id === 'bad') throw new Error('broken repository')
          return availableStatus(project.id)
        },
      },
      concurrency: 2,
      cacheTtlMs: 4_000,
    })

    const result = await service.inspectProjects([
      { id: 'good', name: 'same', path: 'C:\\good' },
      { id: 'bad', name: 'same', path: 'C:\\bad' },
    ])

    expect(result.statuses[0]?.available).toBe(true)
    expect(result.statuses[1]).toMatchObject({ repositoryId: 'bad', available: false })
  })
})

function availableStatus(repositoryId: string): GitStatusSummary {
  return {
    repositoryId,
    available: true,
    branch: 'main',
    detached: false,
    head: null,
    workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
    originUrl: null,
    upstream: null,
    error: null,
  }
}
