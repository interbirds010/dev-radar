import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Dirent } from 'node:fs'
import type { ProjectCategory, ProjectIdentitySummary, ProjectSummary } from '@dev-radar/shared'

interface PackageManifest {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  bin?: unknown
}

const workspaceDirectories = new Set(['apps', 'packages', 'services'])
const skippedDirectories = new Set(['.git', 'node_modules', '.nuxt', '.output', 'dist', 'build', 'coverage', 'vendor'])

export async function inspectProjectIdentity(project: ProjectSummary): Promise<ProjectIdentitySummary> {
  try {
    const rootEntries = await readdir(project.path, { withFileTypes: true })
    const rootNames = new Set(rootEntries.map(entry => entry.name.toLowerCase()))
    const manifests = await readPackageManifests(project.path, rootEntries)
    const dependencies = new Set(manifests.flatMap(manifest => [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]).map(name => name.toLowerCase()))
    const supplemental = await readSupplementalMetadata(project.path, rootNames)
    const signals = new Set([...dependencies, ...supplemental])
    const name = project.name.toLowerCase()

    const frontend = hasAny(signals, ['nuxt', 'next', 'vue', 'react', 'svelte', '@angular/core'])
      || hasAny(rootNames, ['nuxt.config.ts', 'nuxt.config.js', 'next.config.js', 'next.config.mjs', 'vite.config.ts'])
    const backend = hasAny(signals, ['koa', '@koa/router', 'express', 'fastify', '@nestjs/core', 'hono', 'fastapi', 'django', 'flask'])
    const agent = /(^|[-_])(agent|llm)([-_]|$)/.test(name)
      || hasAny(signals, ['openai', '@anthropic-ai/sdk', 'langchain', 'llama-index'])
    const automation = /(^|[-_])(automation|bot|scraper|workflow)([-_]|$)/.test(name)
      || hasAny(signals, ['node-cron', 'agenda', 'bullmq'])
    const tool = manifests.some(manifest => manifest.bin !== undefined)
      || /(^|[-_])(tool|tools|cli|utility|utilities)([-_]|$)/.test(name)

    let category: ProjectCategory | null = null
    if (agent) category = 'agent'
    else if (frontend && backend) category = 'fullstack'
    else if (frontend) category = 'frontend'
    else if (backend) category = 'backend'
    else if (automation) category = 'automation'
    else if (tool) category = 'tool'

    return { category, stack: detectStack(signals, rootNames) }
  } catch {
    return { category: null, stack: [] }
  }
}

async function readPackageManifests(
  repositoryPath: string,
  rootEntries: Dirent[],
): Promise<PackageManifest[]> {
  const paths: string[] = []
  if (rootEntries.some(entry => entry.isFile() && entry.name.toLowerCase() === 'package.json')) {
    paths.push(join(repositoryPath, 'package.json'))
  }

  const rootDirectories = rootEntries
    .filter(entry => entry.isDirectory() && !skippedDirectories.has(entry.name.toLowerCase()))
    .slice(0, 40)

  for (const directory of rootDirectories) {
    paths.push(join(repositoryPath, directory.name, 'package.json'))
    if (!workspaceDirectories.has(directory.name.toLowerCase())) continue
    try {
      const children = await readdir(join(repositoryPath, directory.name), { withFileTypes: true })
      for (const child of children.filter(entry => entry.isDirectory()).slice(0, 40)) {
        paths.push(join(repositoryPath, directory.name, child.name, 'package.json'))
      }
    } catch {
      // A partial identity is safer than failing project discovery.
    }
  }

  const manifests = await Promise.all(paths.map(async (path) => {
    try {
      return JSON.parse(await readFile(path, 'utf8')) as PackageManifest
    } catch {
      return null
    }
  }))
  return manifests.filter((manifest): manifest is PackageManifest => manifest !== null)
}

async function readSupplementalMetadata(repositoryPath: string, rootNames: Set<string>): Promise<string[]> {
  const signals: string[] = []
  for (const fileName of ['requirements.txt', 'pyproject.toml']) {
    if (!rootNames.has(fileName)) continue
    try {
      const content = (await readFile(join(repositoryPath, fileName), 'utf8')).slice(0, 64 * 1024).toLowerCase()
      for (const name of ['streamlit', 'fastapi', 'django', 'flask']) {
        if (content.includes(name)) signals.push(name)
      }
    } catch {
      // Ignore optional metadata that cannot be read.
    }
  }
  return signals
}

function detectStack(signals: Set<string>, rootNames: Set<string>): string[] {
  const stack: string[] = []
  const add = (label: string, present: boolean) => { if (present && stack.length < 3) stack.push(label) }

  add('Nuxt', signals.has('nuxt') || rootNames.has('nuxt.config.ts') || rootNames.has('nuxt.config.js'))
  add('Next.js', signals.has('next') || rootNames.has('next.config.js') || rootNames.has('next.config.mjs'))
  add('Vue', signals.has('vue'))
  add('React', signals.has('react'))
  add('Koa', signals.has('koa'))
  add('Express', signals.has('express'))
  add('Fastify', signals.has('fastify'))
  add('NestJS', signals.has('@nestjs/core'))
  add('Streamlit', signals.has('streamlit'))
  add('FastAPI', signals.has('fastapi'))
  add('Python', rootNames.has('pyproject.toml') || rootNames.has('requirements.txt'))
  add('Tailwind', signals.has('tailwindcss') || rootNames.has('tailwind.config.ts') || rootNames.has('tailwind.config.js'))
  add('TypeScript', signals.has('typescript') || rootNames.has('tsconfig.json'))
  add('Go', rootNames.has('go.mod'))
  add('Rust', rootNames.has('cargo.toml'))
  return stack
}

function hasAny(values: Set<string>, candidates: string[]): boolean {
  return candidates.some(candidate => values.has(candidate))
}
