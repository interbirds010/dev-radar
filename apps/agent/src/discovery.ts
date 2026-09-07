import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { Dirent } from 'node:fs'
import type { ProjectDiscoveryWarning, ProjectSummary } from '@dev-radar/shared'

export const DEFAULT_DISCOVERY_MAX_DEPTH = 4
export const MAX_DISCOVERY_WARNINGS = 20

export const SKIPPED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '.git',
  '.nuxt',
  '.output',
  'dist',
  'build',
  'coverage',
  '.cache',
  '.next',
  'vendor',
])

export type DirectoryEntry = Pick<Dirent, 'name' | 'isDirectory' | 'isFile' | 'isSymbolicLink'>
export type ReadDirectory = (directoryPath: string) => Promise<DirectoryEntry[]>

export interface DiscoveryOptions {
  scanRoot: string
  maxDepth?: number
  readDirectory?: ReadDirectory
}

export interface DiscoveryResult {
  projects: ProjectSummary[]
  warnings: ProjectDiscoveryWarning[]
  durationMs: number
}

interface PendingDirectory {
  path: string
  depth: number
}

const readDirectory: ReadDirectory = async (directoryPath) =>
  readdir(directoryPath, { withFileTypes: true })

export async function discoverRepositories(options: DiscoveryOptions): Promise<DiscoveryResult> {
  const startedAt = performance.now()
  const scanRoot = resolve(options.scanRoot)
  const maxDepth = options.maxDepth ?? DEFAULT_DISCOVERY_MAX_DEPTH
  const readEntries = options.readDirectory ?? readDirectory
  const pending: PendingDirectory[] = [{ path: scanRoot, depth: 0 }]
  const projects: ProjectSummary[] = []
  const warnings: ProjectDiscoveryWarning[] = []

  while (pending.length > 0) {
    const current = pending.shift()!
    let entries: DirectoryEntry[]

    try {
      entries = await readEntries(current.path)
    } catch (error) {
      addWarning(warnings, current.path, error)
      continue
    }

    const gitMarker = entries.find(
      (entry) => entry.name === '.git' && (entry.isDirectory() || entry.isFile()),
    )

    if (gitMarker) {
      projects.push(createProjectSummary(current.path))
      continue
    }

    if (current.depth >= maxDepth) continue

    const childDirectories = entries
      .filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.isSymbolicLink() &&
          !SKIPPED_DIRECTORY_NAMES.has(entry.name.toLowerCase()),
      )
      .map((entry) => resolve(current.path, entry.name))
      .sort(comparePaths)

    for (const childPath of childDirectories) {
      pending.push({ path: childPath, depth: current.depth + 1 })
    }
  }

  projects.sort((left, right) => comparePaths(left.path, right.path))

  return {
    projects,
    warnings,
    durationMs: Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10),
  }
}

function createProjectSummary(repositoryPath: string): ProjectSummary {
  const normalizedPath = resolve(repositoryPath)
  const identityPath = process.platform === 'win32' ? normalizedPath.toLowerCase() : normalizedPath
  const id = createHash('sha256').update(identityPath).digest('hex').slice(0, 16)

  return {
    id: `repo_${id}`,
    name: basename(normalizedPath),
    path: normalizedPath,
  }
}

function comparePaths(left: string, right: string): number {
  return left.toLowerCase().localeCompare(right.toLowerCase(), 'en') || left.localeCompare(right, 'en')
}

function addWarning(warnings: ProjectDiscoveryWarning[], directoryPath: string, error: unknown): void {
  if (warnings.length >= MAX_DISCOVERY_WARNINGS) return
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : 'UNKNOWN'
  warnings.push({ path: directoryPath, code })
}
