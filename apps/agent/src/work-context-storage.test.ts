import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WORK_CONTEXT_SCHEMA_VERSION, type WorkContextSaveInput } from '@dev-radar/shared'
import { createWorkContextStorage, WorkContextStorageError } from './work-context-storage.js'

const directories: string[] = []
async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dev-radar-context-'))
  directories.push(directory)
  return directory
}
const input = (text = '다음 작업'): WorkContextSaveInput => ({
  currentFocus: '한글 기능 구현', actions: [{ id: 'action-1', text, completed: false }], blocker: null, notes: '첫 줄\n둘째 줄',
})

afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })

describe('Work Context storage', () => {
  it('starts empty and creates its directory with schema-versioned UTF-8 JSON', async () => {
    const directory = join(await temporaryDirectory(), 'nested', 'data')
    const storage = createWorkContextStorage({ dataDirectory: directory, now: () => new Date('2026-09-08T00:00:00Z'), createId: () => 'temp' })
    expect(await storage.getAll()).toEqual({ schemaVersion: WORK_CONTEXT_SCHEMA_VERSION, contexts: [] })
    await storage.save('repo_a', input())
    const stored = JSON.parse(await readFile(join(directory, 'work-context.json'), 'utf8'))
    expect(stored.schemaVersion).toBe(1)
    expect(stored.contexts.repo_a.notes).toBe('첫 줄\n둘째 줄')
    expect((await readdir(directory)).filter(name => name.endsWith('.tmp'))).toEqual([])
  })

  it('round trips, normalizes blanks and preserves stable action lifecycle timestamps', async () => {
    let time = '2026-09-08T00:00:00Z'
    let id = 0
    const storage = createWorkContextStorage({ dataDirectory: await temporaryDirectory(), now: () => new Date(time), createId: () => `temp-${id++}` })
    const first = await storage.save('repo_a', { ...input(), blocker: '   ' })
    expect(first.blocker).toBeNull()
    time = '2026-09-08T01:00:00Z'
    const completed = await storage.save('repo_a', { ...input('수정됨'), actions: [{ id: 'action-1', text: '수정됨', completed: true }] })
    expect(completed.actions[0]).toMatchObject({ createdAt: '2026-09-08T00:00:00.000Z', completedAt: '2026-09-08T01:00:00.000Z' })
    time = '2026-09-08T02:00:00Z'
    const reopened = await storage.save('repo_a', { ...input(), actions: [{ id: 'action-1', text: '수정됨', completed: false }] })
    expect(reopened.actions[0]!.completedAt).toBeNull()
    expect((await storage.get('repo_a'))?.updatedAt).toBe('2026-09-08T02:00:00.000Z')
    expect(await storage.delete('repo_a')).toBe(true)
    expect(await storage.get('repo_a')).toBeNull()
  })

  it('normalizes only the exact trimmed no-blocker value', async () => {
    const storage = createWorkContextStorage({ dataDirectory: await temporaryDirectory() })
    expect((await storage.save('repo_a', { ...input(), blocker: null })).blocker).toBeNull()
    expect((await storage.save('repo_a', { ...input(), blocker: '   ' })).blocker).toBeNull()
    expect((await storage.save('repo_a', { ...input(), blocker: '  없음  ' })).blocker).toBeNull()
    expect((await storage.save('repo_a', { ...input(), blocker: '현재 blocker 없음 확인 필요' })).blocker)
      .toBe('현재 blocker 없음 확인 필요')
    expect((await storage.save('repo_a', { ...input(), blocker: '없어요' })).blocker).toBe('없어요')
  })

  it('serializes concurrent saves without corrupting the file', async () => {
    let tick = 0
    const storage = createWorkContextStorage({ dataDirectory: await temporaryDirectory(), now: () => new Date(1_700_000_000_000 + tick++), createId: () => `temp-${tick}` })
    await Promise.all([storage.save('repo_a', input('A')), storage.save('repo_b', input('B'))])
    expect((await storage.getAll()).contexts.map(context => context.projectId).sort()).toEqual(['repo_a', 'repo_b'])
  })

  it('preserves malformed JSON and reports corruption', async () => {
    const directory = await temporaryDirectory()
    const file = join(directory, 'work-context.json')
    await writeFile(file, '{broken', 'utf8')
    const storage = createWorkContextStorage({ dataDirectory: directory })
    await expect(storage.getAll()).rejects.toEqual(expect.objectContaining<Partial<WorkContextStorageError>>({ code: 'corrupt' }))
    await expect(storage.save('repo_a', input())).rejects.toEqual(expect.objectContaining<Partial<WorkContextStorageError>>({ code: 'corrupt' }))
    expect(await readFile(file, 'utf8')).toBe('{broken')
  })

  it('enforces text, action-count and stable-ID bounds', async () => {
    const storage = createWorkContextStorage({ dataDirectory: await temporaryDirectory() })
    await expect(storage.save('repo_a', { ...input(), notes: 'x'.repeat(4_001) })).rejects.toBeInstanceOf(TypeError)
    await expect(storage.save('repo_a', { ...input(), actions: Array.from({ length: 51 }, (_, index) => ({ id: `a-${index}`, text: 'x', completed: false })) })).rejects.toBeInstanceOf(TypeError)
    await expect(storage.save('repo_a', { ...input(), actions: [{ id: '__proto__.x', text: 'x', completed: false }] })).rejects.toBeInstanceOf(TypeError)
  })
})
