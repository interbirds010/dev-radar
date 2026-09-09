import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  WORK_CONTEXT_LIMITS,
  WORK_CONTEXT_SCHEMA_VERSION,
  type WorkContext,
  type WorkContextOverviewResponse,
  type WorkContextSaveInput,
} from '@dev-radar/shared'

interface StoredWorkContexts {
  schemaVersion: typeof WORK_CONTEXT_SCHEMA_VERSION
  contexts: Record<string, WorkContext>
}

export class WorkContextStorageError extends Error {
  constructor(public readonly code: 'unavailable' | 'corrupt') {
    super(code)
  }
}

export interface WorkContextStorage {
  getAll(): Promise<WorkContextOverviewResponse>
  get(projectId: string): Promise<WorkContext | null>
  save(projectId: string, input: WorkContextSaveInput): Promise<WorkContext>
  delete(projectId: string): Promise<boolean>
}

export interface WorkContextStorageOptions {
  dataDirectory: string
  now?: () => Date
  createId?: () => string
}

export function createWorkContextStorage(options: WorkContextStorageOptions): WorkContextStorage {
  const dataDirectory = resolve(options.dataDirectory)
  const storagePath = join(dataDirectory, 'work-context.json')
  const now = options.now ?? (() => new Date())
  const createId = options.createId ?? randomUUID
  let writes = Promise.resolve()

  async function readStore(): Promise<StoredWorkContexts> {
    let source: string
    try {
      source = await readFile(storagePath, 'utf8')
    } catch (error) {
      if (isCode(error, 'ENOENT')) return { schemaVersion: WORK_CONTEXT_SCHEMA_VERSION, contexts: {} }
      throw new WorkContextStorageError('unavailable')
    }
    try {
      const parsed: unknown = JSON.parse(source)
      if (!isStoredWorkContexts(parsed)) throw new Error('invalid schema')
      return parsed
    } catch {
      throw new WorkContextStorageError('corrupt')
    }
  }

  async function atomicWrite(store: StoredWorkContexts): Promise<void> {
    await mkdir(dataDirectory, { recursive: true })
    const temporaryPath = join(dataDirectory, `.work-context.${process.pid}.${createId()}.tmp`)
    const backupPath = join(dataDirectory, `.work-context.${process.pid}.${createId()}.bak`)
    let backedUp = false
    try {
      await writeFile(temporaryPath, `${JSON.stringify(store, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
      try {
        await rename(temporaryPath, storagePath)
      } catch (error) {
        if (!isCode(error, 'EEXIST') && !isCode(error, 'EPERM')) throw error
        await rename(storagePath, backupPath)
        backedUp = true
        try { await rename(temporaryPath, storagePath) }
        catch (replacementError) {
          await rename(backupPath, storagePath).catch(() => undefined)
          throw replacementError
        }
        await unlink(backupPath)
        backedUp = false
      }
    } catch {
      await unlink(temporaryPath).catch(() => undefined)
      if (backedUp) await rename(backupPath, storagePath).catch(() => undefined)
      throw new WorkContextStorageError('unavailable')
    }
  }

  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = writes.then(operation, operation)
    writes = result.then(() => undefined, () => undefined)
    return result
  }

  return {
    getAll() {
      return serialize(async () => {
        const store = await readStore()
        return { schemaVersion: store.schemaVersion, contexts: Object.values(store.contexts) }
      })
    },
    get(projectId) {
      return serialize(async () => (await readStore()).contexts[projectId] ?? null)
    },
    save(projectId, rawInput) {
      return serialize(async () => {
        const input = normalizeInput(rawInput)
        const store = await readStore()
        const existing = store.contexts[projectId]
        const timestamp = now().toISOString()
        const existingActions = new Map(existing?.actions.map(action => [action.id, action]))
        const actions = input.actions.map((action) => {
          const previous = existingActions.get(action.id)
          return {
            id: action.id,
            text: action.text,
            completed: action.completed,
            createdAt: previous?.createdAt ?? timestamp,
            completedAt: action.completed ? previous?.completedAt ?? timestamp : null,
          }
        })
        const context: WorkContext = {
          projectId,
          currentFocus: input.currentFocus,
          actions,
          blocker: input.blocker,
          notes: input.notes,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        }
        store.contexts[projectId] = context
        await atomicWrite(store)
        return context
      })
    },
    delete(projectId) {
      return serialize(async () => {
        const store = await readStore()
        if (!store.contexts[projectId]) return false
        delete store.contexts[projectId]
        await atomicWrite(store)
        return true
      })
    },
  }
}

export function normalizeInput(input: WorkContextSaveInput): WorkContextSaveInput {
  if (input.actions.length > WORK_CONTEXT_LIMITS.actions) throw new TypeError('too many actions')
  const ids = new Set<string>()
  const actions = input.actions.map((action) => {
    const text = normalizeText(action.text, WORK_CONTEXT_LIMITS.actionText, false)!
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(action.id) || ids.has(action.id)) throw new TypeError('invalid action id')
    ids.add(action.id)
    return { id: action.id, text, completed: action.completed }
  })
  return {
    currentFocus: normalizeText(input.currentFocus, WORK_CONTEXT_LIMITS.currentFocus, true),
    actions,
    blocker: normalizeBlocker(input.blocker),
    notes: normalizeText(input.notes, WORK_CONTEXT_LIMITS.notes, true),
  }
}

function normalizeBlocker(value: string | null): string | null {
  const normalized = normalizeText(value, WORK_CONTEXT_LIMITS.blocker, true)
  return normalized === '없음' ? null : normalized
}

function normalizeText(value: string | null, maximum: number, optional: boolean): string | null {
  if (value === null && optional) return null
  if (typeof value !== 'string') throw new TypeError('invalid text')
  const normalized = value.trim()
  if (!normalized && optional) return null
  if (!normalized || normalized.length > maximum) throw new TypeError('invalid text length')
  return normalized
}

function isStoredWorkContexts(value: unknown): value is StoredWorkContexts {
  if (!hasExactKeys(value, ['schemaVersion', 'contexts']) || value.schemaVersion !== WORK_CONTEXT_SCHEMA_VERSION || !isRecord(value.contexts)) return false
  return Object.entries(value.contexts).every(([id, context]) => isContext(context) && context.projectId === id)
}

function isContext(value: unknown): value is WorkContext {
  if (!hasExactKeys(value, ['projectId', 'currentFocus', 'actions', 'blocker', 'notes', 'createdAt', 'updatedAt'])
    || typeof value.projectId !== 'string' || !Array.isArray(value.actions) || value.actions.length > WORK_CONTEXT_LIMITS.actions) return false
  if (!isNullableString(value.currentFocus) || !isNullableString(value.blocker) || !isNullableString(value.notes)) return false
  if ((value.currentFocus?.length ?? 0) > WORK_CONTEXT_LIMITS.currentFocus
    || (value.blocker?.length ?? 0) > WORK_CONTEXT_LIMITS.blocker || (value.notes?.length ?? 0) > WORK_CONTEXT_LIMITS.notes) return false
  if (typeof value.createdAt !== 'string' || typeof value.updatedAt !== 'string') return false
  const ids = new Set<string>()
  return value.actions.every((action) => {
    if (!hasExactKeys(action, ['id', 'text', 'completed', 'createdAt', 'completedAt'])
      || typeof action.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(action.id) || ids.has(action.id)
      || typeof action.text !== 'string' || action.text.length === 0 || action.text.length > WORK_CONTEXT_LIMITS.actionText
      || typeof action.completed !== 'boolean' || typeof action.createdAt !== 'string' || !isNullableString(action.completedAt)) return false
    ids.add(action.id)
    return true
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function hasExactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}
function isNullableString(value: unknown): value is string | null { return value === null || typeof value === 'string' }
function isCode(error: unknown, code: string): boolean { return isRecord(error) && error.code === code }
