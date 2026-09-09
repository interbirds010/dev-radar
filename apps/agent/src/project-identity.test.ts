import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectProjectIdentity } from './project-identity.js'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

async function repository(name: string) {
  const root = await mkdtemp(join(tmpdir(), 'dev-radar-identity-'))
  const path = join(root, name)
  temporaryDirectories.push(root)
  await mkdir(path)
  return { id: `repo_${name}`, name, path }
}

describe('project identity detection', () => {
  it('detects a fullstack workspace from package metadata without reading source files', async () => {
    const project = await repository('workspace')
    await mkdir(join(project.path, 'apps', 'dashboard'), { recursive: true })
    await mkdir(join(project.path, 'apps', 'agent'), { recursive: true })
    await writeFile(join(project.path, 'package.json'), JSON.stringify({ private: true }))
    await writeFile(join(project.path, 'apps', 'dashboard', 'package.json'), JSON.stringify({ dependencies: { nuxt: '1', vue: '1', tailwindcss: '1' } }))
    await writeFile(join(project.path, 'apps', 'agent', 'package.json'), JSON.stringify({ dependencies: { koa: '1' } }))

    await expect(inspectProjectIdentity(project)).resolves.toEqual({
      category: 'fullstack',
      stack: ['Nuxt', 'Vue', 'Koa'],
    })
  })

  it('detects agent and Python metadata while leaving low-confidence projects general', async () => {
    const agent = await repository('daily-signal-agent')
    await writeFile(join(agent.path, 'requirements.txt'), 'streamlit==1.0\n')
    const general = await repository('notes')
    await writeFile(join(general.path, 'README.md'), 'ordinary repository')

    await expect(inspectProjectIdentity(agent)).resolves.toEqual({
      category: 'agent',
      stack: ['Streamlit', 'Python'],
    })
    await expect(inspectProjectIdentity(general)).resolves.toEqual({ category: null, stack: [] })
  })
})
