export interface GitHubRepositoryRef {
  owner: string
  name: string
  url: string
}

export function parseGitHubRemote(remoteUrl: string | null): GitHubRepositoryRef | null {
  if (!remoteUrl) return null

  const value = remoteUrl.trim()
  const scpMatch = /^(?:[^@\s]+@)?github\.com:([^/\s]+)\/([^/\s]+?)\/?$/i.exec(value)
  if (scpMatch) return repositoryRef(scpMatch[1], scpMatch[2])

  try {
    const parsed = new URL(value)
    if (parsed.hostname.toLocaleLowerCase() !== 'github.com') return null
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length !== 2) return null
    return repositoryRef(segments[0], segments[1])
  } catch {
    return null
  }
}

function repositoryRef(ownerValue: string | undefined, nameValue: string | undefined): GitHubRepositoryRef | null {
  const owner = cleanSegment(ownerValue)
  const name = cleanSegment(nameValue)?.replace(/\.git$/i, '')
  if (!owner || !name || owner === '.' || owner === '..' || name === '.' || name === '..') return null
  return { owner, name, url: `https://github.com/${owner}/${name}` }
}

function cleanSegment(value: string | undefined): string | null {
  if (!value) return null
  try {
    const decoded = decodeURIComponent(value).trim()
    return decoded && !/[\\/?#\s]/.test(decoded) ? decoded : null
  } catch {
    return null
  }
}
