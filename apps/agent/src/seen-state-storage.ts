import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  SEEN_STATE_SCHEMA_VERSION,
  type SeenStateInput,
  type SeenStateOverviewResponse,
  type SeenStateSnapshot,
} from '@dev-radar/shared'

interface StoredSeenStates {
  schemaVersion: typeof SEEN_STATE_SCHEMA_VERSION
  states: Record<string, SeenStateSnapshot>
}

export class SeenStateStorageError extends Error {
  constructor(public readonly code: 'unavailable' | 'corrupt') {
    super(code)
  }
}

export interface SeenStateStorage {
  getAll(): Promise<SeenStateOverviewResponse>
  get(projectId: string): Promise<SeenStateSnapshot | null>
  save(projectId: string, input: SeenStateInput): Promise<SeenStateSnapshot>
}

export interface SeenStateStorageOptions {
  dataDirectory: string
  now?: () => Date
  createId?: () => string
}

export function createSeenStateStorage(options: SeenStateStorageOptions): SeenStateStorage {
  const dataDirectory = resolve(options.dataDirectory)
  const storagePath = join(dataDirectory, 'seen-state.json')
  const now = options.now ?? (() => new Date())
  const createId = options.createId ?? randomUUID
  let writes = Promise.resolve()

  async function readStore(): Promise<StoredSeenStates> {
    let source: string
    try {
      source = await readFile(storagePath, 'utf8')
    } catch (error) {
      if (isCode(error, 'ENOENT')) return { schemaVersion: SEEN_STATE_SCHEMA_VERSION, states: {} }
      throw new SeenStateStorageError('unavailable')
    }
    try {
      const parsed: unknown = JSON.parse(source)
      if (!isStoredSeenStates(parsed)) throw new Error('invalid schema')
      return parsed
    } catch {
      throw new SeenStateStorageError('corrupt')
    }
  }

  async function atomicWrite(store: StoredSeenStates): Promise<void> {
    await mkdir(dataDirectory, { recursive: true })
    const temporaryPath = join(dataDirectory, `.seen-state.${process.pid}.${createId()}.tmp`)
    const backupPath = join(dataDirectory, `.seen-state.${process.pid}.${createId()}.bak`)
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
      throw new SeenStateStorageError('unavailable')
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
        return { schemaVersion: store.schemaVersion, states: Object.values(store.states) }
      })
    },
    get(projectId) {
      return serialize(async () => (await readStore()).states[projectId] ?? null)
    },
    save(projectId, rawInput) {
      return serialize(async () => {
        const input = validateSeenStateInput(rawInput)
        const store = await readStore()
        const snapshot: SeenStateSnapshot = { projectId, seenAt: now().toISOString(), ...input }
        store.states[projectId] = snapshot
        await atomicWrite(store)
        return snapshot
      })
    },
  }
}

export function validateSeenStateInput(value: unknown): SeenStateInput {
  const keys = ['headSha', 'branch', 'workingTreeClean', 'changedFileCount', 'runtimeStatus', 'healthStatus', 'githubStatus', 'ciStatus', 'reviewRequestedCount', 'ahead', 'behind']
  if (!hasExactKeys(value, keys)) throw new TypeError('invalid seen state')
  if (!isNullableString(value.headSha) || !isNullableString(value.branch) || !isNullableBoolean(value.workingTreeClean)) throw new TypeError('invalid git state')
  if (!isNullableCount(value.changedFileCount) || !isNullableCount(value.reviewRequestedCount) || !isNullableCount(value.ahead) || !isNullableCount(value.behind)) throw new TypeError('invalid count')
  if (!isOneOf(value.runtimeStatus, ['running', 'stopped', 'unknown'])) throw new TypeError('invalid runtime status')
  if (!isNullableOneOf(value.healthStatus, ['healthy', 'attention', 'unknown'])) throw new TypeError('invalid health status')
  if (!isNullableOneOf(value.githubStatus, ['available', 'unavailable', 'unauthenticated', 'unsupported', 'timeout'])) throw new TypeError('invalid github status')
  if (!isNullableOneOf(value.ciStatus, ['passing', 'failing', 'running', 'unknown', 'none'])) throw new TypeError('invalid ci status')
  return value as unknown as SeenStateInput
}

function isStoredSeenStates(value: unknown): value is StoredSeenStates {
  return hasExactKeys(value, ['schemaVersion', 'states'])
    && value.schemaVersion === SEEN_STATE_SCHEMA_VERSION
    && isRecord(value.states)
    && Object.entries(value.states).every(([id, state]) => isSeenStateSnapshot(state) && state.projectId === id)
}

function isSeenStateSnapshot(value: unknown): value is SeenStateSnapshot {
  if (!isRecord(value) || typeof value.projectId !== 'string' || typeof value.seenAt !== 'string') return false
  const { projectId: _projectId, seenAt: _seenAt, ...input } = value
  try { validateSeenStateInput(input); return true } catch { return false }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }
function hasExactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}
function isNullableString(value: unknown): value is string | null { return value === null || typeof value === 'string' }
function isNullableBoolean(value: unknown): value is boolean | null { return value === null || typeof value === 'boolean' }
function isNullableCount(value: unknown): value is number | null { return value === null || (Number.isSafeInteger(value) && (value as number) >= 0) }
function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T { return typeof value === 'string' && values.includes(value as T) }
function isNullableOneOf<T extends string>(value: unknown, values: readonly T[]): value is T | null { return value === null || isOneOf(value, values) }
function isCode(error: unknown, code: string): boolean { return isRecord(error) && error.code === code }
