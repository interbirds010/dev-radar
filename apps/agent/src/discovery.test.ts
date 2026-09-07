import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  discoverRepositories,
  type DirectoryEntry,
  type ReadDirectory,
} from './discovery.js'
import { createProjectDiscoveryService } from './project-service.js'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true }),
  ))
})

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dev-radar-discovery-'))
  temporaryDirectories.push(directory)
  return directory
}

async function createRepository(repositoryPath: string, marker: 'directory' | 'file' = 'directory') {
  await mkdir(repositoryPath, { recursive: true })
  if (marker === 'directory') await mkdir(join(repositoryPath, '.git'))
  else await writeFile(join(repositoryPath, '.git'), 'gitdir: elsewhere')
}

describe('repository discovery', () => {
  it('finds repositories with directory and file git markers', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'standard'))
    await createRepository(join(root, 'worktree'), 'file')

    const result = await discoverRepositories({ scanRoot: root })

    expect(result.projects.map((project) => project.name)).toEqual(['standard', 'worktree'])
  })

  it('does not mistake ordinary directories for repositories', async () => {
    const root = await createTemporaryDirectory()
    await mkdir(join(root, 'ordinary'))

    const result = await discoverRepositories({ scanRoot: root })

    expect(result.projects).toEqual([])
  })

  it('finds a repository below nested folders', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'group', 'nested-repository'))

    const result = await discoverRepositories({ scanRoot: root })

    expect(result.projects).toHaveLength(1)
    expect(result.projects[0]?.name).toBe('nested-repository')
  })

  it('respects max depth', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'one', 'two', 'too-deep'))

    const result = await discoverRepositories({ scanRoot: root, maxDepth: 1 })

    expect(result.projects).toEqual([])
  })

  it('skips dependency and build directories', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'node_modules', 'dependency-repository'))
    await createRepository(join(root, 'dist', 'generated-repository'))

    const result = await discoverRepositories({ scanRoot: root })

    expect(result.projects).toEqual([])
  })

  it('stops traversing after finding a repository', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'outer'))
    await createRepository(join(root, 'outer', 'packages', 'nested'))

    const result = await discoverRepositories({ scanRoot: root })

    expect(result.projects.map((project) => project.name)).toEqual(['outer'])
  })

  it('continues after an unreadable directory error', async () => {
    const root = await createTemporaryDirectory()
    const blocked = join(root, 'blocked')
    await mkdir(blocked)
    await createRepository(join(root, 'visible'))
    const { readdir } = await import('node:fs/promises')
    const readDirectory: ReadDirectory = async (directoryPath) => {
      if (resolve(directoryPath) === resolve(blocked)) {
        throw Object.assign(new Error('Access denied'), { code: 'EACCES' })
      }
      return readdir(directoryPath, { withFileTypes: true })
    }

    const result = await discoverRepositories({ scanRoot: root, readDirectory })

    expect(result.projects.map((project) => project.name)).toEqual(['visible'])
    expect(result.warnings).toEqual([{ path: resolve(blocked), code: 'EACCES' }])
  })

  it('returns stable identities and deterministic path ordering', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'zeta'))
    await createRepository(join(root, 'Alpha'))

    const first = await discoverRepositories({ scanRoot: root })
    const second = await discoverRepositories({ scanRoot: root })

    expect(first.projects.map((project) => project.name)).toEqual(['Alpha', 'zeta'])
    expect(first.projects.map((project) => project.id)).toEqual(
      second.projects.map((project) => project.id),
    )
  })

  it('keeps duplicate project names distinct by path identity', async () => {
    const root = await createTemporaryDirectory()
    await createRepository(join(root, 'group-a', 'same-name'))
    await createRepository(join(root, 'group-b', 'same-name'))

    const result = await discoverRepositories({ scanRoot: root })

    expect(result.projects.map((project) => project.name)).toEqual(['same-name', 'same-name'])
    expect(new Set(result.projects.map((project) => project.id)).size).toBe(2)
  })

  it('does not follow symbolic links or junctions', async () => {
    const root = await createTemporaryDirectory()
    const linkedTarget = await createTemporaryDirectory()
    await createRepository(join(linkedTarget, 'hidden-repository'))
    const linkedPath = join(root, 'linked')

    try {
      await symlink(linkedTarget, linkedPath, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      const entry = fakeEntry('linked', 'symlink')
      const readDirectory: ReadDirectory = async (directoryPath) =>
        resolve(directoryPath) === resolve(root) ? [entry] : []
      const result = await discoverRepositories({ scanRoot: root, readDirectory })
      expect(result.projects).toEqual([])
      return
    }

    const result = await discoverRepositories({ scanRoot: root })
    expect(result.projects).toEqual([])
  })
})

describe('project discovery cache', () => {
  it('scans on first use and reuses the result within its TTL', async () => {
    let clock = 1_000
    const discover = vi.fn(async () => ({ projects: [], warnings: [], durationMs: 3.2 }))
    const service = createProjectDiscoveryService({
      scanRoot: 'C:\\Documents',
      maxDepth: 4,
      cacheTtlMs: 15_000,
      discover,
      now: () => clock,
    })

    const first = await service.getProjects()
    clock += 5_000
    const second = await service.getProjects()

    expect(first.cached).toBe(false)
    expect(second.cached).toBe(true)
    expect(discover).toHaveBeenCalledTimes(1)
  })
})

function fakeEntry(name: string, type: 'directory' | 'file' | 'symlink'): DirectoryEntry {
  return {
    name,
    isDirectory: () => type === 'directory',
    isFile: () => type === 'file',
    isSymbolicLink: () => type === 'symlink',
  }
}
