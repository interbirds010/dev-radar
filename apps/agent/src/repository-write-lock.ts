export interface RepositoryWriteLock {
  run<T>(projectId: string, operation: () => Promise<T>): Promise<T>
}

export function createRepositoryWriteLock(): RepositoryWriteLock {
  const locks = new Map<string, Promise<unknown>>()

  return {
    async run<T>(projectId: string, operation: () => Promise<T>): Promise<T> {
      const previous = locks.get(projectId) ?? Promise.resolve()
      const current = previous.catch(() => undefined).then(operation)
      locks.set(projectId, current)
      try { return await current }
      finally { if (locks.get(projectId) === current) locks.delete(projectId) }
    },
  }
}
