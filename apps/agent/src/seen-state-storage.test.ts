import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SeenStateInput } from '@dev-radar/shared'
import { createSeenStateStorage, SeenStateStorageError } from './seen-state-storage.js'

const directories: string[] = []
const input = (overrides: Partial<SeenStateInput> = {}): SeenStateInput => ({
  headSha: 'abc', branch: 'main', workingTreeClean: true, changedFileCount: 0,
  runtimeStatus: 'stopped', healthStatus: 'healthy', githubStatus: 'available',
  ciStatus: 'passing', reviewRequestedCount: 0, ahead: 0, behind: 0, ...overrides,
})

async function directory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'dev-radar-seen-'))
  directories.push(path)
  return path
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('seen state storage', () => {
  it('starts without a baseline, saves one, and preserves it across storage instances', async () => {
    const dataDirectory = await directory()
    const first = createSeenStateStorage({ dataDirectory, now: () => new Date('2026-09-09T01:00:00Z') })
    expect(await first.get('repo')).toBeNull()
    expect(await first.save('repo', input())).toMatchObject({ projectId: 'repo', seenAt: '2026-09-09T01:00:00.000Z' })

    const restarted = createSeenStateStorage({ dataDirectory })
    expect(await restarted.get('repo')).toMatchObject({ projectId: 'repo', headSha: 'abc', changedFileCount: 0 })
  })

  it('protects corrupt JSON instead of overwriting it', async () => {
    const dataDirectory = await directory()
    const storagePath = join(dataDirectory, 'seen-state.json')
    await writeFile(storagePath, '{broken', 'utf8')
    const storage = createSeenStateStorage({ dataDirectory })
    await expect(storage.getAll()).rejects.toEqual(expect.objectContaining<SeenStateStorageError>({ code: 'corrupt' }))
    await expect(storage.save('repo', input())).rejects.toEqual(expect.objectContaining<SeenStateStorageError>({ code: 'corrupt' }))
    expect(await readFile(storagePath, 'utf8')).toBe('{broken')
  })

  it('serializes concurrent writes without dropping projects', async () => {
    const dataDirectory = await directory()
    const storage = createSeenStateStorage({ dataDirectory })
    await Promise.all([
      storage.save('one', input({ headSha: 'one' })),
      storage.save('two', input({ headSha: 'two' })),
    ])
    const response = await storage.getAll()
    expect(response.states.map(state => state.projectId).sort()).toEqual(['one', 'two'])
  })

  it('rejects extra fields and invalid compact metadata', async () => {
    const storage = createSeenStateStorage({ dataDirectory: await directory() })
    await expect(storage.save('repo', { ...input(), source: 'secret' } as SeenStateInput)).rejects.toThrow(TypeError)
    await expect(storage.save('repo', input({ changedFileCount: -1 }))).rejects.toThrow(TypeError)
  })
})
