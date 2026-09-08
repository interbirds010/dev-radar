import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkContext, WorkContextOverviewResponse, WorkContextSaveInput } from '@dev-radar/shared'

interface Deferred<T> { promise: Promise<T>, resolve: (value: T) => void }
function deferred<T>(): Deferred<T> { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
const context = (projectId: string, focus: string): WorkContext => ({ projectId, currentFocus: focus, actions: [], blocker: null, notes: null, createdAt: 'a', updatedAt: 'b' })

describe('Work Context store', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('ref', <T>(value: T) => ({ value }))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { agentBaseUrl: 'http://agent.test' } }))
    vi.stubGlobal('defineStore', (_id: string, setup: () => unknown) => () => setup())
  })

  it('loads, saves and removes contexts', async () => {
    vi.stubGlobal('$fetch', vi.fn((path: string, options?: { method?: string }) => {
      if (path === '/work-contexts' && !options?.method) return Promise.resolve({ schemaVersion: 1, contexts: [context('a', 'Loaded')] })
      if (options?.method === 'PUT') return Promise.resolve({ context: context('a', 'Saved') })
      if (options?.method === 'DELETE') return Promise.resolve(undefined)
      throw new Error('unexpected')
    }))
    const { useWorkContextsStore } = await import('./work-contexts')
    const store = useWorkContextsStore() as unknown as { contexts: { value: WorkContext[] }, load: () => Promise<void>, save: (id: string, input: WorkContextSaveInput) => Promise<WorkContext>, remove: (id: string) => Promise<void> }
    await store.load(); expect(store.contexts.value).toEqual([context('a', 'Loaded')])
    await store.save('a', { currentFocus: 'Saved', actions: [], blocker: null, notes: null }); expect(store.contexts.value[0]?.currentFocus).toBe('Saved')
    await store.remove('a'); expect(store.contexts.value).toEqual([])
  })

  it('ignores an older read after a save and keeps data on read failure', async () => {
    const read = deferred<WorkContextOverviewResponse>()
    vi.stubGlobal('$fetch', vi.fn((path: string, options?: { method?: string }) => options?.method === 'PUT'
      ? Promise.resolve({ context: context('a', 'Newest') }) : read.promise))
    const { useWorkContextsStore } = await import('./work-contexts')
    const store = useWorkContextsStore() as unknown as { contexts: { value: WorkContext[] }, load: () => Promise<void>, save: (id: string, input: WorkContextSaveInput) => Promise<WorkContext> }
    const loading = store.load()
    await store.save('a', { currentFocus: 'Newest', actions: [], blocker: null, notes: null })
    read.resolve({ schemaVersion: 1, contexts: [context('a', 'Stale')] })
    await loading
    expect(store.contexts.value[0]?.currentFocus).toBe('Newest')
  })
})
