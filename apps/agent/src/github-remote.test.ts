import { describe, expect, it } from 'vitest'
import { parseGitHubRemote } from './github-remote.js'

describe('GitHub remote parser', () => {
  it('parses HTTPS remotes', () => {
    expect(parseGitHubRemote('https://github.com/acme/console.git')).toEqual({
      owner: 'acme', name: 'console', url: 'https://github.com/acme/console',
    })
  })

  it('parses SCP and URL-style SSH remotes', () => {
    expect(parseGitHubRemote('git@github.com:acme/console.git')?.name).toBe('console')
    expect(parseGitHubRemote('ssh://git@github.com/acme/console.git')?.owner).toBe('acme')
  })

  it('ignores non-GitHub providers', () => {
    expect(parseGitHubRemote('https://gitlab.com/acme/console.git')).toBeNull()
  })

  it('rejects malformed or nested remotes', () => {
    expect(parseGitHubRemote('not a remote')).toBeNull()
    expect(parseGitHubRemote('https://github.com/acme/console/extra')).toBeNull()
  })
})
