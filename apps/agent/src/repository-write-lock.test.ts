import { describe, expect, it } from 'vitest'
import { createRepositoryWriteLock } from './repository-write-lock.js'

describe('repository write lock', () => {
  it('serializes different Git write services for the same project ID', async () => {
    const lock = createRepositoryWriteLock()
    const events: string[] = []
    let releaseFirst!: () => void
    let markStarted!: () => void
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve })
    const firstStarted = new Promise<void>(resolve => { markStarted = resolve })

    const revertWrite = lock.run('repo', async () => {
      events.push('revert:start')
      markStarted()
      await firstGate
      events.push('revert:end')
    })
    const pushWrite = lock.run('repo', async () => {
      events.push('push:start')
      events.push('push:end')
    })

    await firstStarted
    expect(events).toEqual(['revert:start'])
    releaseFirst()
    await Promise.all([revertWrite, pushWrite])
    expect(events).toEqual(['revert:start', 'revert:end', 'push:start', 'push:end'])
  })
})
