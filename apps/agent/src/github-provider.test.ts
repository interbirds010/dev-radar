import { describe, expect, it } from 'vitest'
import type { GitHubAdapter } from './github-adapter.js'
import { mapAuthenticationStatus } from './github-adapter.js'
import { createGitHubProvider, mapCiRun, mapRepository } from './github-provider.js'

const metadata = {
  data: {
    repository: {
      name: 'radar',
      url: 'https://github.com/acme/radar',
      owner: { login: 'acme' },
      defaultBranchRef: { name: 'main', target: { oid: 'abcdef123456', committedDate: '2026-09-08T00:00:00Z' } },
      pullRequests: {
        totalCount: 2,
        nodes: [{
          number: 7,
          title: 'Tighten status copy',
          url: 'https://github.com/acme/radar/pull/7',
          isDraft: false,
          updatedAt: '2026-09-08T01:00:00Z',
          headRefName: 'copy',
          baseRefName: 'main',
          author: { login: 'octo' },
          reviewRequests: { nodes: [{ requestedReviewer: { login: 'viewer' } }] },
        }],
      },
    },
    search: { issueCount: 1 },
  },
}

describe('GitHub provider mappings', () => {
  it('maps authenticated and unauthenticated states', () => {
    expect(mapAuthenticationStatus('authenticated', 'viewer')).toEqual({ available: true, authenticated: true, userLogin: 'viewer' })
    expect(mapAuthenticationStatus('unauthenticated')).toEqual({ available: true, authenticated: false, userLogin: null })
  })

  it('maps repository and remote default-branch metadata', () => {
    const result = mapRepository(metadata, 'viewer')
    expect(result.repository).toEqual({ owner: 'acme', name: 'radar', url: 'https://github.com/acme/radar', defaultBranch: 'main' })
    expect(result.remote).toEqual({ defaultBranchSha: 'abcdef123456', updatedAt: '2026-09-08T00:00:00Z' })
  })

  it('maps bounded pull requests and review requests', () => {
    const result = mapRepository(metadata, 'viewer').pullRequests
    expect(result.openCount).toBe(2)
    expect(result.reviewRequestedCount).toBe(1)
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ number: 7, authorLogin: 'octo', reviewRequested: true })
  })

  it('maps successful CI', () => {
    expect(mapCiRun({ status: 'completed', conclusion: 'success' }).status).toBe('passing')
  })

  it('maps failed CI', () => {
    expect(mapCiRun({ status: 'completed', conclusion: 'failure' }).status).toBe('failing')
  })

  it('maps running CI', () => {
    expect(mapCiRun({ status: 'in_progress', conclusion: '' }).status).toBe('running')
  })

  it('maps repositories without Actions', () => {
    expect(mapCiRun(null).status).toBe('none')
  })

  it('uses only bounded read-only commands', async () => {
    const calls: string[][] = []
    const adapter: GitHubAdapter = {
      checkAuthentication: async () => mapAuthenticationStatus('authenticated', 'viewer'),
      runJson: async <T>(args: readonly string[]) => {
        calls.push([...args])
        return (args[0] === 'api' ? metadata : []) as T
      },
    }
    const result = await createGitHubProvider(adapter, () => new Date('2026-09-08T02:00:00Z'))
      .inspect('repo-1', { owner: 'acme', name: 'radar', url: 'https://github.com/acme/radar' }, 'viewer')

    expect(result.status).toBe('available')
    expect(result.fetchedAt).toBe('2026-09-08T02:00:00.000Z')
    expect(calls).toHaveLength(2)
    expect(calls[0]?.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(calls[1]).toContain('1')
    expect(calls.flat()).not.toContain('merge')
  })
})
