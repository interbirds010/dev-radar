import { describe, expect, it } from 'vitest'
import { GitCommandError, type GitAdapter } from './git-adapter.js'
import { createRecentCommitsInspector, parseRecentCommits } from './recent-commits.js'

describe('recent commits', () => {
  it('parses bounded commit metadata without source or diff data', () => {
    const records = Array.from({ length: 7 }, (_, index) =>
      `${index}sha\u0000${index}short\u0000Commit ${index}\u00002026-09-0${index + 1}T00:00:00Z\u001e`,
    ).join('')
    const commits = parseRecentCommits(records)
    expect(commits).toHaveLength(5)
    expect(commits[0]).toEqual({ sha: '0sha', shortSha: '0short', subject: 'Commit 0', committedAt: '2026-09-01T00:00:00Z' })
    expect(JSON.stringify(commits)).not.toContain('diff')
  })

  it('uses a bounded log request and maps failures to partial states', async () => {
    const calls: string[][] = []
    const adapter: GitAdapter = {
      run: async (_path, args) => {
        calls.push([...args])
        return { stdout: 'full\u0000short\u0000Title\u00002026-09-09T00:00:00Z\u001e', stderr: '' }
      },
    }
    const project = { id: 'repo', name: 'Repo', path: 'C:\\Repo' }
    expect((await createRecentCommitsInspector(adapter).inspect(project)).commits).toHaveLength(1)
    expect(calls[0]).toEqual(['log', '--max-count=5', '--format=%H%x00%h%x00%s%x00%cI%x1e'])

    const timeout: GitAdapter = { run: async () => { throw new GitCommandError('timeout', null) } }
    expect(await createRecentCommitsInspector(timeout).inspect(project)).toEqual({ repositoryId: 'repo', status: 'timeout', commits: [] })
  })
})
