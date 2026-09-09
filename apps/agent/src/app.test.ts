import request from 'supertest'
import { describe, expect, it } from 'vitest'
import type { GitHubOverviewResponse, GitPushPreview, GitPushSuccess, GitRevertPreview, GitRevertSuccess, GitStatusSummary, ProjectDiscoveryResponse, RuntimeSummary, SeenStateInput, SeenStateSnapshot, WorkContext } from '@dev-radar/shared'
import { createAgentApp } from './app.js'
import { WorkContextStorageError, type WorkContextStorage } from './work-context-storage.js'
import { SeenStateStorageError, type SeenStateStorage } from './seen-state-storage.js'
import { QuickActionError, type QuickActionInput, type QuickActionService } from './quick-action.js'
import { SafeGitRevertError, type SafeGitRevertService } from './safe-git-revert.js'
import { SafeGitPushError, type SafeGitPushService } from './safe-git-push.js'

const projectsResponse: ProjectDiscoveryResponse = {
  scanRoot: 'C:\\Users\\dev\\Documents',
  projects: [
    { id: 'repo_123', name: 'DevRadar', path: 'C:\\Users\\dev\\Documents\\DevRadar' },
  ],
  warnings: [],
  durationMs: 12.4,
  cached: false,
}

const gitStatus: GitStatusSummary = {
  repositoryId: 'repo_123',
  available: true,
  branch: 'main',
  detached: false,
  head: {
    sha: '1234567890abcdef',
    shortSha: '1234567',
    subject: 'Initial commit',
    committedAt: '2026-09-07T00:00:00Z',
  },
  workingTree: { clean: true, staged: 0, modified: 0, untracked: 0, conflicted: 0 },
  originUrl: null,
  upstream: null,
  error: null,
}

const runtimeStatus: RuntimeSummary = {
  repositoryId: 'repo_123',
  status: 'running',
  processes: [{ pid: 123, parentPid: 100, executable: 'node.exe' }],
  ports: [{ port: 3001, address: '::1', pid: 123 }],
  primaryUrl: 'http://localhost:3001',
  error: null,
}

const runtimeBatch = {
  statuses: [runtimeStatus],
  durationMs: 8.4,
  processSnapshotDurationMs: 5.1,
  portSnapshotDurationMs: 7.2,
  cached: false,
}

const githubBatch: GitHubOverviewResponse = {
  projects: [{
    repositoryId: 'repo_123',
    status: 'unsupported',
    authenticated: null,
    repository: null,
    remote: null,
    pullRequests: null,
    ci: null,
    fetchedAt: null,
  }],
  durationMs: 2.1,
  cached: false,
}

function workContextStorage(initial: WorkContext | null = null): WorkContextStorage {
  let current = initial
  return {
    getAll: async () => ({ schemaVersion: 1, contexts: current ? [current] : [] }),
    get: async () => current,
    save: async (projectId, input) => (current = {
      projectId, ...input,
      actions: input.actions.map(action => ({ ...action, createdAt: '2026-09-08T00:00:00.000Z', completedAt: action.completed ? '2026-09-08T01:00:00.000Z' : null })),
      createdAt: '2026-09-08T00:00:00.000Z', updatedAt: '2026-09-08T01:00:00.000Z',
    }),
    delete: async () => { const existed = current !== null; current = null; return existed },
  }
}

function seenStateStorage(initial: SeenStateSnapshot | null = null): SeenStateStorage {
  let current = initial
  return {
    getAll: async () => ({ schemaVersion: 1, states: current ? [current] : [] }),
    get: async () => current,
    save: async (projectId, input) => (current = { projectId, seenAt: '2026-09-09T00:00:00.000Z', ...input }),
  }
}

const seenStateInput: SeenStateInput = {
  headSha: '1234567890abcdef', branch: 'main', workingTreeClean: true, changedFileCount: 0,
  runtimeStatus: 'running', healthStatus: 'healthy', githubStatus: 'unsupported', ciStatus: null,
  reviewRequestedCount: null, ahead: null, behind: null,
}

describe('DevRadar agent', () => {
  it('returns its health metadata', async () => {
    const response = await request(createAgentApp().callback()).get('/health')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      ok: true,
      service: 'dev-radar-agent',
      version: '0.1.0',
    })
  })

  it('returns discovered projects', async () => {
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 4.2, cached: false }),
      },
      runtime: { inspectProjects: async () => runtimeBatch },
    }).callback()).get('/projects')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      ...projectsResponse,
      projects: [{
        ...projectsResponse.projects[0],
        identity: { category: null, stack: [] },
        git: gitStatus,
        runtime: runtimeStatus,
      }],
      gitDurationMs: 4.2,
      gitCached: false,
      runtimeDurationMs: 8.4,
      processSnapshotDurationMs: 5.1,
      portSnapshotDurationMs: 7.2,
      runtimeCached: false,
    })
  })

  it('bypasses Git and runtime caches on explicit refresh', async () => {
    let gitForceValue = false
    let runtimeForceValue = false
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async (_projects, options) => {
          gitForceValue = options?.force ?? false
          return { statuses: [gitStatus], durationMs: 1, cached: false }
        },
      },
      runtime: {
        inspectProjects: async (_projects, options) => {
          runtimeForceValue = options?.force ?? false
          return runtimeBatch
        },
      },
    }).callback()).get('/projects?refresh=1')

    expect(response.status).toBe(200)
    expect(gitForceValue).toBe(true)
    expect(runtimeForceValue).toBe(true)
  })

  it('returns GitHub metadata separately and forces only its remote cache', async () => {
    let githubForceValue = false
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 1, cached: true }),
      },
      github: {
        inspectProjects: async (_projects, _statuses, options) => {
          githubForceValue = options?.force ?? false
          return githubBatch
        },
      },
      runtime: { inspectProjects: async () => runtimeBatch },
    }).callback()).get('/github-overview?refresh=1')

    expect(response.status).toBe(200)
    expect(response.body).toEqual(githubBatch)
    expect(githubForceValue).toBe(true)
  })

  it('returns explainable project health from cached local and remote sources', async () => {
    const response = await request(createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      gitStatus: {
        inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 1, cached: true }),
      },
      github: { inspectProjects: async () => githubBatch },
      runtime: { inspectProjects: async () => runtimeBatch },
      now: () => new Date('2026-09-08T12:00:00Z'),
    }).callback()).get('/project-health')

    expect(response.status).toBe(200)
    expect(response.body.evaluatedAt).toBe('2026-09-08T12:00:00.000Z')
    expect(response.body.projects).toEqual([expect.objectContaining({
      repositoryId: 'repo_123',
      projectName: 'DevRadar',
      status: 'healthy',
      issues: [],
      primaryReason: 'No actionable issues detected.',
    })])
  })

  it('does not expose unknown routes', async () => {
    const response = await request(createAgentApp().callback()).get('/git-status')

    expect(response.status).toBe(404)
  })

  it('loads bounded recent commit metadata for one discovered project', async () => {
    let recentCommitInspections = 0
    const app = createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse },
      recentCommits: { inspect: async project => {
        recentCommitInspections += 1
        return { repositoryId: project.id, status: 'available' as const, commits: [gitStatus.head!] }
      } },
    }).callback()

    expect((await request(app).get('/projects')).status).toBe(200)
    expect(recentCommitInspections).toBe(0)

    const response = await request(app).get('/projects/repo_123/recent-commits')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ repositoryId: 'repo_123', status: 'available', commits: [gitStatus.head] })
    expect(recentCommitInspections).toBe(1)
    expect((await request(createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse } }).callback())
      .get('/projects/missing/recent-commits')).status).toBe(404)
  })

  it('accepts only allowlisted open actions for a currently discovered project', async () => {
    const calls: QuickActionInput[] = []
    const quickActions: QuickActionService = { execute: async input => { calls.push(input); return { ok: true, action: input.action } } }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, quickActions }).callback()

    for (const action of ['vscode', 'folder', 'terminal'] as const) {
      const response = await request(app).post('/projects/repo_123/actions/open').send({ action })
      expect(response.status).toBe(200)
      expect(response.body).toEqual({ ok: true, action })
    }
    expect(calls.map(call => [call.action, call.project.id, call.project.path])).toEqual([
      ['vscode', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar'],
      ['folder', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar'],
      ['terminal', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar'],
    ])
  })

  it('resolves Runtime and GitHub launch targets from current server metadata', async () => {
    const calls: QuickActionInput[] = []
    const quickActions: QuickActionService = { execute: async input => { calls.push(input); return { ok: true, action: input.action } } }
    const githubAvailable: GitHubOverviewResponse = { ...githubBatch, projects: [{
      ...githubBatch.projects[0]!, status: 'available', authenticated: true,
      repository: { owner: 'interbirds010', name: 'dev-radar', url: 'https://github.com/interbirds010/dev-radar', defaultBranch: 'main' },
    }] }
    const app = createAgentApp({
      projectDiscovery: { getProjects: async () => projectsResponse }, quickActions,
      runtime: { inspectProjects: async () => runtimeBatch },
      gitStatus: { inspectProjects: async () => ({ statuses: [gitStatus], durationMs: 1, cached: true }) },
      github: { inspectProjects: async () => githubAvailable },
    }).callback()

    expect((await request(app).post('/projects/repo_123/actions/open').send({ action: 'runtime-url' })).status).toBe(200)
    expect((await request(app).post('/projects/repo_123/actions/open').send({ action: 'github' })).status).toBe(200)
    expect(calls[0]?.runtime?.primaryUrl).toBe('http://localhost:3001')
    expect(calls[1]?.github?.repository?.url).toBe('https://github.com/interbirds010/dev-radar')
  })

  it('rejects unknown projects, actions and all client-supplied launch targets', async () => {
    let calls = 0
    const quickActions: QuickActionService = { execute: async input => { calls += 1; return { ok: true, action: input.action } } }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, quickActions }).callback()

    expect((await request(app).post('/projects/missing/actions/open').send({ action: 'folder' })).status).toBe(404)
    expect((await request(app).post('/projects/repo_123/actions/open').send({ action: 'shell' })).status).toBe(400)
    for (const field of ['path', 'executable', 'args', 'url']) {
      const response = await request(app).post('/projects/repo_123/actions/open').send({ action: 'folder', [field]: 'untrusted' })
      expect(response.status).toBe(400)
      expect(response.body).toEqual({ error: { code: 'invalid_request', message: 'Invalid request' } })
    }
    expect(calls).toBe(0)
  })

  it('returns a safe action error without exposing raw launcher details', async () => {
    const quickActions: QuickActionService = { execute: async () => { throw new QuickActionError('action_unavailable', '터미널을 열 수 없습니다.') } }
    const response = await request(createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, quickActions }).callback())
      .post('/projects/repo_123/actions/open').send({ action: 'terminal' })
    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: { code: 'action_unavailable', message: '터미널을 열 수 없습니다.' } })
    expect(JSON.stringify(response.body)).not.toContain('Users')
  })

  it('previews and executes a revert using only a discovered project and exact SHA fields', async () => {
    const target = 'a'.repeat(40)
    const head = 'b'.repeat(40)
    const preview: GitRevertPreview = {
      projectId: 'repo_123', projectName: 'DevRadar', branch: 'main', currentHeadSha: head, currentHeadShortSha: head.slice(0, 7),
      targetCommitSha: target, targetCommitShortSha: target.slice(0, 7), targetCommitSubject: 'Target', targetCommitCommittedAt: '2026-09-09T00:00:00Z',
      workingTreeClean: true, conflicted: 0, upstream: null, canRevert: true, blocker: null,
    }
    const success: GitRevertSuccess = { ok: true, revertedCommitSha: target, newHeadSha: 'c'.repeat(40), newHeadShortSha: 'ccccccc', newCommitSubject: 'Revert "Target"' }
    const calls: string[][] = []
    const safeGitRevert: SafeGitRevertService = {
      preview: async (project, sha) => { calls.push(['preview', project.id, project.path, sha]); return preview },
      execute: async (project, sha, expected) => { calls.push(['execute', project.id, project.path, sha, expected]); return success },
    }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, safeGitRevert }).callback()

    const previewResponse = await request(app).get(`/projects/repo_123/git/revert-preview/${target}`)
    const executeResponse = await request(app).post('/projects/repo_123/git/revert').send({ targetCommitSha: target, expectedHeadSha: head })
    expect(previewResponse.body).toEqual(preview)
    expect(executeResponse.body).toEqual(success)
    expect(calls).toEqual([
      ['preview', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar', target],
      ['execute', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar', target, head],
    ])
    expect(JSON.stringify([previewResponse.body, executeResponse.body])).not.toMatch(/source|diff|Documents/i)
  })

  it('rejects unknown revert projects, malformed SHA and arbitrary execute controls', async () => {
    let calls = 0
    const safeGitRevert: SafeGitRevertService = {
      preview: async () => { calls += 1; throw new SafeGitRevertError('invalid_commit_sha', '올바른 commit SHA가 아닙니다.') },
      execute: async () => { calls += 1; throw new Error('must not execute') },
    }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, safeGitRevert }).callback()
    expect((await request(app).get(`/projects/missing/git/revert-preview/${'a'.repeat(40)}`)).status).toBe(404)
    expect((await request(app).get('/projects/repo_123/git/revert-preview/not-a-sha')).status).toBe(400)

    const valid = { targetCommitSha: 'a'.repeat(40), expectedHeadSha: 'b'.repeat(40) }
    for (const field of ['path', 'args', 'command', 'message', 'mainline', 'force', 'push', 'remote', 'branch']) {
      const response = await request(app).post('/projects/repo_123/git/revert').send({ ...valid, [field]: 'untrusted' })
      expect(response.status).toBe(400)
      expect(response.body).toEqual({ error: { code: 'invalid_request', message: 'Invalid request' } })
    }
    expect(calls).toBe(1)
  })

  it('returns safe revert errors without raw command or repository paths', async () => {
    const safeGitRevert: SafeGitRevertService = {
      preview: async () => { throw new Error('not used') },
      execute: async () => { throw new SafeGitRevertError('revert_abort_failed', 'Revert 중단 후 repository 복구를 확인하지 못했습니다. 직접 Git 상태를 확인하세요.') },
    }
    const response = await request(createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, safeGitRevert }).callback())
      .post('/projects/repo_123/git/revert').send({ targetCommitSha: 'a'.repeat(40), expectedHeadSha: 'b'.repeat(40) })
    expect(response.status).toBe(409)
    expect(response.body.error.code).toBe('revert_abort_failed')
    expect(JSON.stringify(response.body)).not.toMatch(/Users|git revert|--abort/i)
  })

  it('previews and executes push with only server-derived project data and expected SHAs', async () => {
    const local = 'c'.repeat(40)
    const remote = 'b'.repeat(40)
    const preview: GitPushPreview = {
      projectId: 'repo_123', projectName: 'DevRadar', branch: 'main', currentHeadSha: local, currentHeadShortSha: 'ccccccc',
      upstream: 'origin/main', remoteHeadSha: remote, remoteHeadShortSha: 'bbbbbbb', ahead: 1, behind: 0,
      commitsToPush: [{ sha: local, shortSha: 'ccccccc', subject: 'Local commit', committedAt: '2026-09-09T00:00:00Z' }],
      canPush: true, blocker: null,
    }
    const success: GitPushSuccess = {
      ok: true, projectId: 'repo_123', branch: 'main', upstream: 'origin/main', localHeadSha: local,
      localHeadShortSha: 'ccccccc', remoteHeadSha: local, remoteHeadShortSha: 'ccccccc',
    }
    const calls: string[][] = []
    const safeGitPush: SafeGitPushService = {
      preview: async project => { calls.push(['preview', project.id, project.path]); return preview },
      execute: async (project, head, remoteHead) => { calls.push(['execute', project.id, project.path, head, remoteHead]); return success },
    }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, safeGitPush }).callback()
    expect((await request(app).get('/projects/repo_123/git/push-preview')).body).toEqual(preview)
    expect((await request(app).post('/projects/repo_123/git/push').send({ expectedHeadSha: local, expectedRemoteHeadSha: remote })).body).toEqual(success)
    expect(calls).toEqual([
      ['preview', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar'],
      ['execute', 'repo_123', 'C:\\Users\\dev\\Documents\\DevRadar', local, remote],
    ])
    expect(JSON.stringify([preview, success])).not.toMatch(/source|diff|stderr|command|Documents/i)
  })

  it('rejects arbitrary push controls and returns safe push errors', async () => {
    let calls = 0
    const safeGitPush: SafeGitPushService = {
      preview: async () => { calls += 1; throw new SafeGitPushError('remote_unavailable', '원격 branch의 현재 상태를 확인할 수 없습니다.') },
      execute: async () => { calls += 1; throw new SafeGitPushError('push_failed', 'GitHub에 반영하지 못했습니다.') },
    }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, safeGitPush }).callback()
    const previewResponse = await request(app).get('/projects/repo_123/git/push-preview')
    expect(previewResponse.status).toBe(409)
    expect(previewResponse.body).toEqual({ error: { code: 'remote_unavailable', message: '원격 branch의 현재 상태를 확인할 수 없습니다.' } })

    const valid = { expectedHeadSha: 'a'.repeat(40), expectedRemoteHeadSha: 'b'.repeat(40) }
    for (const field of ['remote', 'branch', 'refspec', 'url', 'args', 'force', 'username', 'token', 'path', 'command']) {
      const response = await request(app).post('/projects/repo_123/git/push').send({ ...valid, [field]: 'untrusted' })
      expect(response.status).toBe(400)
      expect(response.body).toEqual({ error: { code: 'invalid_request', message: 'Invalid request' } })
    }
    const failed = await request(app).post('/projects/repo_123/git/push').send(valid)
    expect(failed.status).toBe(409)
    expect(failed.body.error.code).toBe('push_failed')
    expect(JSON.stringify(failed.body)).not.toMatch(/Users|git push|stderr|token/i)
    expect(calls).toBe(2)
  })

  it('reads, saves, updates action state and deletes Work Context by project ID', async () => {
    const storage = workContextStorage()
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, workContexts: storage }).callback()
    expect((await request(app).get('/work-contexts')).body).toEqual({ schemaVersion: 1, contexts: [] })
    expect((await request(app).get('/work-contexts/repo_123')).body).toEqual({ context: null })
    const saved = await request(app).put('/work-contexts/repo_123').send({
      currentFocus: 'Focus', actions: [{ id: 'action-1', text: 'Next', completed: false }], blocker: null, notes: null,
    })
    expect(saved.status).toBe(200)
    expect(saved.body.context.actions[0]).toMatchObject({ id: 'action-1', completed: false })
    const completed = await request(app).put('/work-contexts/repo_123').send({
      currentFocus: 'Focus', actions: [{ id: 'action-1', text: 'Edited', completed: true }], blocker: 'Blocked', notes: 'Note',
    })
    expect(completed.body.context.actions[0]).toMatchObject({ text: 'Edited', completed: true })
    expect((await request(app).delete('/work-contexts/repo_123')).status).toBe(204)
    expect((await request(app).get('/work-contexts/repo_123')).body).toEqual({ context: null })
  })

  it('reads and saves seen baselines without polling endpoints changing them', async () => {
    const storage = seenStateStorage()
    let saves = 0
    const originalSave = storage.save
    storage.save = async (id, input) => { saves += 1; return originalSave(id, input) }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, seenStates: storage }).callback()
    expect((await request(app).get('/seen-states')).body).toEqual({ schemaVersion: 1, states: [] })
    expect((await request(app).get('/projects')).status).toBe(200)
    expect((await request(app).get('/project-health')).status).toBe(200)
    expect(saves).toBe(0)
    const saved = await request(app).put('/seen-states/repo_123').send(seenStateInput)
    expect(saved.status).toBe(200)
    expect(saved.body.state).toMatchObject({ projectId: 'repo_123', ...seenStateInput })
    expect(saves).toBe(1)
    expect((await request(app).get('/seen-states/repo_123')).body.state).toEqual(saved.body.state)
    expect((await request(app).put('/seen-states/missing').send(seenStateInput)).status).toBe(404)
  })

  it('keeps same-name projects separate and validates current discovery IDs', async () => {
    const storage = workContextStorage()
    const discovery = { ...projectsResponse, projects: [
      projectsResponse.projects[0]!, { id: 'repo_456', name: 'DevRadar', path: 'C:\\Elsewhere\\DevRadar' },
    ] }
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => discovery }, workContexts: storage }).callback()
    expect((await request(app).put('/work-contexts/missing').send({ currentFocus: null, actions: [], blocker: null, notes: null })).status).toBe(404)
    expect((await request(app).get('/work-contexts/repo_456')).status).toBe(200)
  })

  it('rejects invalid and unknown Work Context fields', async () => {
    const app = createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, workContexts: workContextStorage() }).callback()
    const unknown = await request(app).put('/work-contexts/repo_123').send({ currentFocus: null, actions: [], blocker: null, notes: null, token: 'nope' })
    const malformed = await request(app).put('/work-contexts/repo_123').set('Content-Type', 'application/json').send('{broken')
    expect(unknown.status).toBe(400)
    expect(malformed.status).toBe(400)
  })

  it('returns a safe unavailable response without exposing storage paths', async () => {
    const unavailable: WorkContextStorage = {
      getAll: async () => { throw new WorkContextStorageError('corrupt') },
      get: async () => { throw new WorkContextStorageError('unavailable') },
      save: async () => { throw new WorkContextStorageError('unavailable') },
      delete: async () => { throw new WorkContextStorageError('unavailable') },
    }
    const response = await request(createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, workContexts: unavailable }).callback()).get('/work-contexts')
    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: { code: 'storage_corrupt', message: 'Work Context storage is unavailable' } })
    expect(JSON.stringify(response.body)).not.toContain('Users')
  })

  it('keeps seen state storage failures partial and path-free', async () => {
    const unavailable: SeenStateStorage = {
      getAll: async () => { throw new SeenStateStorageError('corrupt') },
      get: async () => { throw new SeenStateStorageError('unavailable') },
      save: async () => { throw new SeenStateStorageError('unavailable') },
    }
    const response = await request(createAgentApp({ projectDiscovery: { getProjects: async () => projectsResponse }, seenStates: unavailable }).callback()).get('/seen-states')
    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: { code: 'storage_corrupt', message: 'Seen state storage is unavailable' } })
    expect(JSON.stringify(response.body)).not.toContain('Users')
  })

  it('allows the dashboard origin without using a wildcard', async () => {
    const response = await request(createAgentApp().callback())
      .get('/health')
      .set('Origin', 'http://localhost:3000')

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000')
  })

  it('allows a loopback fallback port but rejects external origins', async () => {
    const app = createAgentApp().callback()
    const fallbackPort = await request(app).get('/health').set('Origin', 'http://localhost:3001')
    const external = await request(app).get('/health').set('Origin', 'https://example.com')

    expect(fallbackPort.headers['access-control-allow-origin']).toBe('http://localhost:3001')
    expect(external.headers['access-control-allow-origin']).toBeUndefined()
  })
})
