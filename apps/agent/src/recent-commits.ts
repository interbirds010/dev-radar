import type { GitHeadSummary, GitRecentCommitsResponse, ProjectSummary } from '@dev-radar/shared'
import { GitCommandError, type GitAdapter } from './git-adapter.js'

const MAX_RECENT_COMMITS = 5

export interface RecentCommitsInspector {
  inspect(project: ProjectSummary): Promise<GitRecentCommitsResponse>
}

export function createRecentCommitsInspector(adapter: GitAdapter): RecentCommitsInspector {
  return {
    async inspect(project) {
      try {
        const result = await adapter.run(project.path, [
          'log',
          `--max-count=${MAX_RECENT_COMMITS}`,
          '--format=%H%x00%h%x00%s%x00%cI%x1e',
        ])
        return { repositoryId: project.id, status: 'available', commits: parseRecentCommits(result.stdout) }
      } catch (error) {
        return {
          repositoryId: project.id,
          status: error instanceof GitCommandError && error.reason === 'timeout' ? 'timeout' : 'unavailable',
          commits: [],
        }
      }
    },
  }
}

export function parseRecentCommits(output: string): GitHeadSummary[] {
  return output
    .split('\x1e')
    .map(record => record.replace(/^\r?\n|\r?\n$/g, ''))
    .filter(Boolean)
    .slice(0, MAX_RECENT_COMMITS)
    .flatMap((record) => {
      const [sha, shortSha, subject, committedAt] = record.split('\0')
      return sha && shortSha && subject !== undefined && committedAt
        ? [{ sha, shortSha, subject, committedAt }]
        : []
    })
}
