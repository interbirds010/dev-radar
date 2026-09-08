<script setup lang="ts">
import { WORK_CONTEXT_LIMITS, type GitHubSummary, type ProjectHealthSummary, type WorkContext } from '@dev-radar/shared'
import { handoffReady } from './utils/handoff'
import { useHandoff } from './composables/useHandoff'
import { useWorkContextEditor } from './composables/useWorkContextEditor'
import {
  githubUnavailableMessage,
  selectProjects,
  summarizeGitHub,
  summarizeProjects,
  type ProjectFilter,
  type ProjectSort,
} from './utils/project-overview'

const agent = useAgentStore()
const projects = useProjectsStore()
const workContexts = useWorkContextsStore()
const searchQuery = ref('')
const activeFilter = ref<ProjectFilter>('all')
const sortBy = ref<ProjectSort>('health')
const handoff = useHandoff()
const handoffDialog = ref<HTMLDialogElement | null>(null)
const workContextDialog = ref<HTMLDialogElement | null>(null)
const editor = useWorkContextEditor()
const canHandoff = computed(() => handoffReady(projects.status, projects.githubStatus, projects.healthStatus, workContexts.status))

async function openHandoff(repositoryId: string): Promise<void> {
  if (!canHandoff.value) return
  const project = allProjects.value.find(project => project.id === repositoryId)
  if (!project) return
  handoff.open({ project, github: githubFor(repositoryId) ?? null, health: healthFor(repositoryId) ?? null,
    workContext: workContextFor(repositoryId) ?? null,
    workContextStatus: workContexts.status === 'ready' ? 'ready' : 'unavailable',
    generatedAt: new Date().toISOString(), localObservedAt: projects.lastUpdatedAt?.toISOString() ?? null })
  await nextTick()
  if (handoff.preview.value) handoffDialog.value?.showModal()
}

function closeHandoff(): void {
  handoffDialog.value?.close()
  handoff.close()
}

function copyHandoff(): void {
  void handoff.copy(text => navigator.clipboard.writeText(text))
}

const allProjects = computed(() => projects.discovery?.projects ?? [])
const githubByRepositoryId = computed(() => new Map(
  (projects.githubOverview?.projects ?? []).map((summary) => [summary.repositoryId, summary]),
))
const healthByRepositoryId = computed(() => new Map(
  (projects.healthOverview?.projects ?? []).map((summary) => [summary.repositoryId, summary]),
))
const workContextByRepositoryId = computed(() => new Map(workContexts.contexts.map(context => [context.projectId, context])))
const workContextFormValid = computed(() => editor.draft.value.actions.length <= WORK_CONTEXT_LIMITS.actions
  && editor.draft.value.actions.every(action => action.text.trim().length > 0 && action.text.trim().length <= WORK_CONTEXT_LIMITS.actionText))
const overview = computed(() => summarizeProjects(allProjects.value, healthByRepositoryId.value))
const githubMetrics = computed(() => summarizeGitHub(projects.githubOverview?.projects ?? []))
const visibleProjects = computed(() => selectProjects(allProjects.value, {
  search: searchQuery.value,
  filter: activeFilter.value,
  sort: sortBy.value,
  github: githubByRepositoryId.value,
  health: healthByRepositoryId.value,
}))
const hasActiveView = computed(() => Boolean(searchQuery.value.trim()) || activeFilter.value !== 'all')
const filterOptions = computed<Array<{ value: ProjectFilter, label: string, count: number }>>(() => [
  { value: 'all', label: 'All', count: overview.value.total },
  { value: 'healthy', label: 'Healthy', count: filterCount('healthy') },
  { value: 'attention', label: 'Attention', count: filterCount('attention') },
  { value: 'unknown', label: 'Unknown', count: filterCount('unknown') },
  { value: 'running', label: 'Running', count: overview.value.running },
  { value: 'changes', label: 'Changes', count: overview.value.changes },
])

const statusLabel = computed(() => {
  if (agent.status === 'connected') return 'Connected'
  if (agent.status === 'disconnected') return 'Disconnected'
  return 'Checking'
})

const statusMessage = computed(() => {
  if (agent.status === 'connected') {
    return `Local agent v${agent.health?.version ?? '0.1.0'} is responding.`
  }
  if (agent.status === 'disconnected') {
    return 'Start the local agent to begin monitoring.'
  }
  return 'Looking for the local agent.'
})

const relativeTimeFormatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

function branchLabel(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  if (!project.git.available) return 'Git unavailable'
  if (project.git.detached) return `Detached · ${project.git.head?.shortSha ?? 'no HEAD'}`
  return project.git.branch ?? 'Unborn branch'
}

function changeCount(project: NonNullable<typeof projects.discovery>['projects'][number]): number {
  const tree = project.git.workingTree
  return tree ? tree.staged + tree.modified + tree.untracked + tree.conflicted : 0
}

function changeSummary(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  const tree = project.git.workingTree
  if (!tree) return 'Git status unavailable'
  if (tree.clean) return 'Clean'

  return [
    tree.staged ? `${tree.staged} staged` : '',
    tree.modified ? `${tree.modified} modified` : '',
    tree.untracked ? `${tree.untracked} untracked` : '',
    tree.conflicted ? `${tree.conflicted} conflicted` : '',
  ].filter(Boolean).join(' · ')
}

function relativeCommitTime(timestamp: string): string {
  const elapsedSeconds = Math.round((new Date(timestamp).getTime() - Date.now()) / 1000)
  const intervals = [
    { unit: 'day' as const, seconds: 86_400 },
    { unit: 'hour' as const, seconds: 3_600 },
    { unit: 'minute' as const, seconds: 60 },
  ]
  const interval = intervals.find(({ seconds }) => Math.abs(elapsedSeconds) >= seconds)
  return interval
    ? relativeTimeFormatter.format(Math.round(elapsedSeconds / interval.seconds), interval.unit)
    : 'just now'
}

function runtimeLabel(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  if (project.runtime.status === 'running') return 'Running'
  if (project.runtime.status === 'unknown') return 'Runtime unknown'
  return 'Stopped'
}

function processLabel(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  const process = project.runtime.processes[0]
  if (!process) return ''
  const extra = project.runtime.processes.length - 1
  return `${process.executable ?? 'Process'} · PID ${process.pid}${extra ? ` · +${extra}` : ''}`
}

function portUrl(
  project: NonNullable<typeof projects.discovery>['projects'][number],
  port: number,
): string | null {
  return project.runtime.primaryUrl?.endsWith(`:${port}`) ? project.runtime.primaryUrl : null
}

function formatDuration(milliseconds: number): string {
  return milliseconds < 1_000
    ? `${Math.round(milliseconds)} ms`
    : `${(milliseconds / 1_000).toFixed(1)} s`
}

function filterCount(filter: ProjectFilter): number {
  return selectProjects(allProjects.value, {
    filter,
    github: githubByRepositoryId.value,
    health: healthByRepositoryId.value,
  }).length
}

function githubFor(repositoryId: string): GitHubSummary | undefined {
  return githubByRepositoryId.value.get(repositoryId)
}

function healthFor(repositoryId: string): ProjectHealthSummary | undefined {
  return healthByRepositoryId.value.get(repositoryId)
}

function workContextFor(repositoryId: string): WorkContext | undefined {
  return workContextByRepositoryId.value.get(repositoryId)
}

function pendingActions(context: WorkContext | undefined) {
  return context?.actions.filter(action => !action.completed) ?? []
}

function completedActions(context: WorkContext | undefined) {
  return context?.actions.filter(action => action.completed)
    .sort((left, right) => (right.completedAt ?? '').localeCompare(left.completedAt ?? '') || right.createdAt.localeCompare(left.createdAt)) ?? []
}

function hasWorkContext(context: WorkContext | undefined): boolean {
  return Boolean(context && (context.currentFocus || context.blocker || context.notes || context.actions.length))
}

async function openWorkContext(projectId: string): Promise<void> {
  const project = allProjects.value.find(item => item.id === projectId)
  if (!project) return
  editor.open(project, workContextFor(projectId) ?? null)
  await nextTick()
  workContextDialog.value?.showModal()
}

function requestCloseWorkContext(): void {
  if (editor.isDirty.value && !window.confirm('Discard unsaved Work Context changes?')) return
  workContextDialog.value?.close()
  editor.close()
}

async function saveWorkContext(): Promise<void> {
  if (!editor.project.value || !workContextFormValid.value) return
  const projectId = editor.project.value.id
  const input = {
    currentFocus: editor.draft.value.currentFocus,
    actions: editor.draft.value.actions.map(action => ({ ...action })),
    blocker: editor.draft.value.blocker,
    notes: editor.draft.value.notes,
  }
  const submittedDraft = JSON.stringify(input)
  editor.saveStatus.value = 'saving'
  try {
    const saved = await workContexts.save(projectId, input)
    if (editor.project.value?.id === projectId && JSON.stringify(editor.draft.value) === submittedDraft) editor.saved(saved)
  } catch {
    if (editor.project.value?.id === projectId) editor.saveStatus.value = 'failed'
  }
}

async function clearWorkContext(): Promise<void> {
  if (!editor.project.value || !window.confirm('Clear this project Work Context?')) return
  editor.saveStatus.value = 'saving'
  try {
    await workContexts.remove(editor.project.value.id)
    workContextDialog.value?.close()
    editor.close()
  } catch { editor.saveStatus.value = 'failed' }
}

function refreshAll(): void {
  void projects.loadProjects(true)
  void workContexts.load()
}

function healthTone(health: ProjectHealthSummary | undefined): string {
  if (health?.status === 'healthy') return 'border-accent/20 bg-accent/[0.07] text-accent'
  if (health?.status === 'attention') return 'border-amber-300/20 bg-amber-300/[0.08] text-amber-200'
  return 'border-slate-400/20 bg-slate-400/[0.07] text-slate-300'
}

function incompleteCoverage(health: ProjectHealthSummary): string | null {
  const source = health.coverage.find(({ status }) => ['unavailable', 'stale', 'partial'].includes(status))
  return source ? `${source.source} coverage ${source.status}` : null
}

function ciLabel(github: GitHubSummary): string {
  if (!github.ci) return 'CI unknown'
  if (github.ci.status === 'passing') return 'CI passing'
  if (github.ci.status === 'failing') return 'CI failed'
  if (github.ci.status === 'running') return 'CI running'
  if (github.ci.status === 'none') return 'No Actions'
  return 'CI unknown'
}

function remoteRelation(
  project: NonNullable<typeof projects.discovery>['projects'][number],
  github: GitHubSummary,
): string | null {
  if (!github.repository || !github.remote || !project.git.head) return null
  if (project.git.branch === github.repository.defaultBranch) {
    return project.git.head.sha === github.remote.defaultBranchSha
      ? 'Matches local HEAD'
      : 'Remote differs from local HEAD'
  }
  return `Default branch HEAD ${github.remote.defaultBranchSha.slice(0, 7)}`
}

function clearView(): void {
  searchQuery.value = ''
  activeFilter.value = 'all'
}

onMounted(() => agent.startPolling())
onBeforeUnmount(() => agent.stopPolling())

watch(
  () => agent.status,
  (status, previousStatus) => {
    if (status === 'connected' && previousStatus !== 'connected') {
      void projects.loadProjects()
      void workContexts.load()
    }
    if (status === 'disconnected') {
      projects.markUnavailable()
      workContexts.markUnavailable()
    }
  },
)
</script>

<template>
  <div class="min-h-screen">
    <header class="border-b border-line/80">
      <div class="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
        <div class="flex items-center gap-3">
          <div class="grid h-8 w-8 place-items-center rounded-lg border border-accent/30 bg-accent/10" aria-hidden="true">
            <svg class="h-4 w-4 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M4 15.5 8 11l3 3 5-6 4 4.5" />
              <path d="M4 20h16" />
            </svg>
          </div>
          <span class="text-sm font-semibold tracking-wide text-ink">DevRadar</span>
        </div>
        <div class="text-right">
          <span class="block font-mono text-xs uppercase tracking-[0.16em] text-muted">Local + GitHub</span>
          <time v-if="projects.lastUpdatedAt" class="mt-0.5 hidden text-xs text-slate-500 sm:block" :datetime="projects.lastUpdatedAt.toISOString()">
            Updated {{ projects.lastUpdatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }}
          </time>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-7xl px-5 py-10 sm:px-8 sm:py-14">
      <section class="mb-8 max-w-2xl">
        <p class="mb-3 font-mono text-xs uppercase tracking-[0.2em] text-accent">Control center</p>
        <h1 class="text-3xl font-semibold tracking-[-0.035em] text-ink sm:text-4xl">Local development, in view.</h1>
        <p class="mt-4 max-w-xl text-base leading-7 text-muted">See the health of your local workspace from one quiet, focused dashboard.</p>
      </section>

      <section v-if="projects.discovery" class="mb-5 overflow-hidden rounded-2xl border border-line bg-panel/75" aria-label="Workspace overview">
        <dl class="grid grid-cols-2 divide-x divide-y divide-line sm:grid-cols-5 sm:divide-y-0">
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">Projects</dt>
            <dd class="mt-1 font-mono text-2xl font-medium text-ink">{{ overview.total }}</dd>
          </div>
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">Running</dt>
            <dd class="mt-1 font-mono text-2xl font-medium text-accent">{{ overview.running }}</dd>
          </div>
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">With changes</dt>
            <dd class="mt-1 font-mono text-2xl font-medium" :class="overview.changes ? 'text-amber-200' : 'text-ink'">{{ overview.changes }}</dd>
          </div>
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">Needs attention</dt>
            <dd class="mt-1 font-mono text-2xl font-medium" :class="overview.attention ? 'text-amber-200' : 'text-ink'">{{ overview.attention }}</dd>
          </div>
          <div class="col-span-2 p-4 sm:col-span-1 sm:p-5">
            <dt class="text-xs text-muted">Listening ports</dt>
            <dd class="mt-1 font-mono text-2xl font-medium text-ink">{{ overview.listeningPorts }}</dd>
          </div>
        </dl>
        <div
          v-if="projects.githubStatus === 'ready'"
          class="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-xs text-muted sm:px-5"
        >
          <span class="font-medium text-ink">GitHub action queue</span>
          <span>Reviews <strong class="ml-1 font-mono font-medium" :class="githubMetrics.reviewRequests ? 'text-amber-200' : 'text-ink'">{{ githubMetrics.reviewRequests }}</strong></span>
          <span>CI failing <strong class="ml-1 font-mono font-medium" :class="githubMetrics.failingCi ? 'text-rose-300' : 'text-ink'">{{ githubMetrics.failingCi }}</strong></span>
          <span class="ml-auto hidden font-mono text-slate-600 sm:inline">{{ githubMetrics.repositories }} GitHub repositories</span>
        </div>
        <div v-else-if="projects.githubStatus === 'loading'" class="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
          Loading GitHub metadata separately from local status...
        </div>
      </section>

      <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1.28fr)]">
        <section class="min-w-0 rounded-2xl border border-line bg-panel/90 p-6 shadow-panel" aria-labelledby="agent-status-heading">
          <div class="flex items-start justify-between gap-4">
            <div>
              <p class="font-mono text-xs uppercase tracking-[0.18em] text-muted">Agent</p>
              <h2 id="agent-status-heading" class="mt-2 text-lg font-medium text-ink">Agent Status</h2>
            </div>
            <span
              class="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium"
              :class="agent.status === 'connected'
                ? 'border-accent/25 bg-accent/10 text-accent'
                : agent.status === 'disconnected'
                  ? 'border-rose-400/20 bg-rose-400/10 text-rose-300'
                  : 'border-line bg-white/[0.03] text-muted'"
              role="status"
              aria-live="polite"
            >
              <span
                class="h-1.5 w-1.5 rounded-full"
                :class="agent.status === 'connected' ? 'bg-accent' : agent.status === 'disconnected' ? 'bg-rose-300' : 'animate-pulse bg-muted'"
                aria-hidden="true"
              />
              {{ statusLabel }}
            </span>
          </div>

          <div class="mt-12 border-t border-line pt-5">
            <p class="text-sm leading-6 text-muted">{{ statusMessage }}</p>
            <button
              class="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-white/[0.025] px-3.5 text-sm font-medium text-ink transition hover:border-slate-500 hover:bg-white/[0.05] focus:outline-none focus:ring-2 focus:ring-accent/40"
              type="button"
              @click="agent.checkHealth"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M20 7v5h-5" />
                <path d="M4 17v-5h5" />
                <path d="M6.1 9A7 7 0 0 1 18 6l2 2M17.9 15A7 7 0 0 1 6 18l-2-2" />
              </svg>
              Check again
            </button>
          </div>
        </section>

        <section class="min-h-72 min-w-0 rounded-2xl border border-line bg-panel/90 p-6 shadow-panel" aria-labelledby="projects-heading">
          <div class="flex items-center justify-between gap-4">
            <div>
              <p class="font-mono text-xs uppercase tracking-[0.18em] text-muted">Workspace</p>
              <h2 id="projects-heading" class="mt-2 text-lg font-medium text-ink">Projects</h2>
            </div>
            <span class="rounded-md border border-line bg-black/10 px-2.5 py-1 font-mono text-xs text-muted">
              {{ visibleProjects.length }} / {{ overview.total }} shown
            </span>
          </div>

          <div v-if="projects.discovery" class="mt-5 flex items-start justify-between gap-4 border-b border-line pb-4">
            <div class="min-w-0">
              <p class="font-mono text-xs uppercase tracking-[0.14em] text-muted">Scanning</p>
              <p class="mt-1 truncate font-mono text-xs text-slate-400" :title="projects.discovery.scanRoot">
                {{ projects.discovery.scanRoot }}
              </p>
            </div>
            <button
              class="shrink-0 rounded-lg border border-line px-3 py-2 text-sm font-medium text-ink transition hover:border-slate-500 hover:bg-white/[0.04] focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:cursor-wait disabled:opacity-50"
              type="button"
              :disabled="projects.status === 'loading'"
              @click="refreshAll"
            >
              Refresh
            </button>
          </div>

          <div
            v-if="projects.discovery?.warnings.length"
            class="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3.5 py-3 text-sm text-amber-100"
            role="status"
          >
            {{ projects.discovery.warnings.length }} {{ projects.discovery.warnings.length === 1 ? 'directory' : 'directories' }} could not be scanned.
          </div>

          <div v-if="projects.discovery" class="mt-4 space-y-3 border-b border-line pb-4">
            <label class="block">
              <span class="sr-only">Search projects</span>
              <input
                v-model="searchQuery"
                class="h-10 w-full rounded-lg border border-line bg-black/15 px-3.5 text-sm text-ink outline-none transition placeholder:text-slate-600 hover:border-slate-600 focus:border-accent/60 focus:ring-2 focus:ring-accent/20"
                type="search"
                placeholder="Search name, path, branch, or remote"
              >
            </label>
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex flex-wrap gap-2" aria-label="Filter projects">
                <button
                  v-for="option in filterOptions"
                  :key="option.value"
                  class="min-h-9 rounded-lg border px-3 text-xs font-medium transition active:translate-y-px focus:outline-none focus:ring-2 focus:ring-accent/30"
                  :class="activeFilter === option.value
                    ? 'border-accent/30 bg-accent/10 text-accent'
                    : 'border-line bg-white/[0.025] text-muted hover:border-slate-500 hover:text-ink'"
                  type="button"
                  :aria-pressed="activeFilter === option.value"
                  @click="activeFilter = option.value"
                >
                  {{ option.label }} <span class="ml-1 font-mono opacity-70">{{ option.count }}</span>
                </button>
              </div>
              <label class="flex items-center gap-2 text-xs text-muted">
                Sort
                <select
                  v-model="sortBy"
                  class="h-9 rounded-lg border border-line bg-[#0d1218] px-2.5 text-xs text-ink outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20"
                >
                  <option value="health">Health priority</option>
                  <option value="recent">Recent commit</option>
                  <option value="name">Name</option>
                </select>
              </label>
            </div>
          </div>

          <div v-if="projects.status === 'loading'" class="mt-6 space-y-3" aria-live="polite" aria-label="Loading projects">
            <div v-for="item in 3" :key="item" class="h-16 animate-pulse rounded-xl border border-line bg-white/[0.025]" />
          </div>

          <div
            v-else-if="agent.status === 'disconnected' || projects.status === 'unavailable'"
            class="mt-6 grid min-h-40 place-items-center rounded-xl border border-dashed border-line bg-black/10 px-6 text-center"
          >
            <div>
              <p class="text-sm font-medium text-ink">Project discovery is unavailable.</p>
              <p class="mt-1 text-sm text-muted">Start the local agent to scan your workspace.</p>
            </div>
          </div>

          <ul v-else-if="visibleProjects.length" class="mt-4 space-y-3" aria-label="Discovered projects">
            <li
              v-for="project in visibleProjects"
              :key="project.id"
              class="rounded-xl border border-line bg-black/10 px-4 py-4"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div class="flex min-w-0 items-center gap-3">
                  <div class="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-white/[0.025] text-accent" aria-hidden="true">
                    <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                      <path d="M3.5 6.5h6l2 2H20.5v10h-17z" />
                      <path d="M3.5 8.5h17" />
                    </svg>
                  </div>
                  <div class="min-w-0">
                    <p class="truncate text-sm font-semibold text-ink">{{ project.name }}</p>
                  </div>
                </div>

                <div class="flex flex-wrap justify-start gap-2 sm:shrink-0 sm:justify-end">
                  <span
                    class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
                    :class="project.runtime.status === 'running'
                      ? 'border-accent/25 bg-accent/10 text-accent'
                      : project.runtime.status === 'unknown'
                        ? 'border-amber-300/20 bg-amber-300/[0.08] text-amber-200'
                        : 'border-line bg-white/[0.025] text-muted'"
                  >
                    <span
                      class="h-1.5 w-1.5 rounded-full"
                      :class="project.runtime.status === 'running' ? 'bg-accent' : project.runtime.status === 'unknown' ? 'bg-amber-200' : 'border border-muted'"
                      aria-hidden="true"
                    />
                    {{ runtimeLabel(project) }}
                  </span>
                  <span
                    v-if="project.git.available && project.git.workingTree"
                    class="rounded-full border px-2.5 py-1 text-xs font-medium"
                    :class="project.git.workingTree.clean
                      ? 'border-accent/20 bg-accent/[0.08] text-accent'
                      : 'border-amber-300/20 bg-amber-300/[0.08] text-amber-200'"
                    :title="changeSummary(project)"
                  >
                    {{ project.git.workingTree.clean ? 'Clean' : `${changeCount(project)} changes` }}
                  </span>
                </div>
              </div>

              <p class="mt-4 border-t border-line/80 pt-3 font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-slate-500">Detected</p>
              <section class="mt-2" :aria-label="`${project.name} health`">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="mr-auto font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">Health</p>
                  <span
                    class="rounded-md border px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]"
                    :class="healthTone(healthFor(project.id))"
                  >
                    {{ healthFor(project.id)?.status ?? (projects.healthStatus === 'loading' ? 'evaluating' : 'unknown') }}
                  </span>
                </div>
                <template v-if="healthFor(project.id)">
                  <p
                    class="mt-2 text-sm font-medium leading-5"
                    :class="healthFor(project.id)?.status === 'attention' ? 'text-amber-100' : 'text-ink'"
                  >
                    {{ healthFor(project.id)?.primaryReason }}
                  </p>
                  <ul v-if="(healthFor(project.id)?.issues.length ?? 0) > 1" class="mt-2 space-y-1">
                    <li
                      v-for="issue in healthFor(project.id)?.issues.slice(1, 3)"
                      :key="issue.code"
                      class="text-xs text-muted"
                    >
                      <span class="mr-1 font-mono uppercase text-slate-400">{{ issue.severity }}</span>
                      {{ issue.title }}
                    </li>
                  </ul>
                  <p v-if="incompleteCoverage(healthFor(project.id)!)" class="mt-2 font-mono text-[11px] text-slate-500">
                    {{ incompleteCoverage(healthFor(project.id)!) }}
                  </p>
                </template>
                <p v-else class="mt-2 text-xs text-muted">
                  {{ projects.healthStatus === 'loading' ? 'Combining local and GitHub signals...' : 'Health evaluation is unavailable.' }}
                </p>
              </section>

              <p class="mt-4 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">Local</p>
              <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/80 pt-3">
                <span v-if="project.runtime.status === 'running'" class="font-mono text-xs text-muted">
                  {{ processLabel(project) }}
                </span>
                <span v-else-if="project.runtime.status === 'unknown'" class="text-xs text-amber-200">
                  {{ project.runtime.error === 'timeout' ? 'Runtime inspection timed out.' : 'Runtime inspection unavailable.' }}
                </span>
                <span v-else class="text-xs text-muted">No matching local process.</span>

                <div v-if="project.runtime.ports.length" class="flex flex-wrap items-center gap-2">
                  <template v-for="port in project.runtime.ports.slice(0, 3)" :key="`${port.pid}:${port.address}:${port.port}`">
                    <a
                      v-if="portUrl(project, port.port)"
                      class="rounded-md border border-accent/20 bg-accent/[0.07] px-2 py-1 font-mono text-xs text-accent transition hover:bg-accent/[0.12] focus:outline-none focus:ring-2 focus:ring-accent/40"
                      :href="portUrl(project, port.port) ?? undefined"
                      target="_blank"
                      rel="noreferrer"
                      :title="`Open ${portUrl(project, port.port)}`"
                    >
                      :{{ port.port }}
                    </a>
                    <span v-else class="rounded-md border border-line bg-white/[0.025] px-2 py-1 font-mono text-xs text-ink" :title="`${port.address} · PID ${port.pid}`">
                      :{{ port.port }}
                    </span>
                  </template>
                  <span v-if="project.runtime.ports.length > 3" class="font-mono text-xs text-muted">+{{ project.runtime.ports.length - 3 }}</span>
                </div>
              </div>

              <div v-if="project.git.available" class="mt-3 grid gap-3 border-t border-line/60 pt-3 sm:grid-cols-[0.72fr_1.28fr]">
                <div>
                  <p class="font-mono text-xs uppercase tracking-[0.12em] text-muted">Branch</p>
                  <p class="mt-1 truncate font-mono text-sm text-ink">{{ branchLabel(project) }}</p>
                  <p class="mt-1 text-xs text-muted">{{ changeSummary(project) }}</p>
                </div>

                <div v-if="project.git.head" class="min-w-0">
                  <p class="font-mono text-xs uppercase tracking-[0.12em] text-muted">Last commit</p>
                  <div class="mt-1 flex min-w-0 items-baseline gap-2">
                    <span class="shrink-0 font-mono text-sm text-accent">{{ project.git.head.shortSha }}</span>
                    <span class="truncate text-sm text-ink" :title="project.git.head.subject">{{ project.git.head.subject }}</span>
                  </div>
                  <time class="mt-1 block text-xs text-muted" :datetime="project.git.head.committedAt">
                    {{ relativeCommitTime(project.git.head.committedAt) }}
                  </time>
                </div>
                <div v-else class="text-sm text-muted">No commits yet.</div>
              </div>

              <div v-if="project.git.available" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line/60 pt-3 text-xs text-muted">
                <span
                  v-if="project.git.upstream"
                  class="font-mono"
                  title="Based on local Git tracking refs. No fetch is performed."
                >
                  Local tracking · {{ project.git.upstream.name }}
                  <span class="ml-1 text-ink">↑{{ project.git.upstream.ahead }} ↓{{ project.git.upstream.behind }}</span>
                </span>
                <span v-else>No upstream</span>
                <span v-if="project.git.originUrl" class="min-w-0 truncate font-mono" :title="project.git.originUrl">
                  origin · {{ project.git.originUrl }}
                </span>
                <span v-else>No origin</span>
              </div>

              <div v-else class="mt-4 border-t border-line/80 pt-3">
                <p class="text-sm text-rose-300">Git status unavailable</p>
                <p class="mt-1 text-xs text-muted">
                  {{ project.git.error === 'timeout' ? 'The inspection timed out.' : 'The repository could not be inspected.' }}
                </p>
              </div>

              <section class="mt-3 border-t border-line/60 pt-3" :aria-label="`${project.name} GitHub status`">
                <div class="flex items-center justify-between gap-3">
                  <p class="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">GitHub</p>
                  <span v-if="projects.githubStatus === 'loading'" class="animate-pulse text-xs text-muted">Checking...</span>
                </div>

                <template v-if="githubFor(project.id)?.status === 'available'">
                  <div class="mt-2 flex flex-wrap items-center gap-2">
                    <span
                      class="rounded-md border px-2 py-1 text-xs font-medium"
                      :class="githubFor(project.id)?.ci?.status === 'passing'
                        ? 'border-accent/20 bg-accent/[0.07] text-accent'
                        : githubFor(project.id)?.ci?.status === 'failing'
                          ? 'border-rose-400/20 bg-rose-400/[0.08] text-rose-300'
                          : githubFor(project.id)?.ci?.status === 'running'
                            ? 'border-amber-300/20 bg-amber-300/[0.08] text-amber-200'
                            : 'border-line bg-white/[0.025] text-muted'"
                    >
                      {{ ciLabel(githubFor(project.id)!) }}
                    </span>
                    <span class="text-xs text-muted">
                      <strong class="font-mono font-medium text-ink">{{ githubFor(project.id)?.pullRequests?.openCount ?? 0 }}</strong> open PR
                    </span>
                    <span v-if="githubFor(project.id)?.pullRequests?.reviewRequestedCount" class="text-xs text-amber-200">
                      <strong class="font-mono font-medium">{{ githubFor(project.id)?.pullRequests?.reviewRequestedCount }}</strong> needs your review
                    </span>
                  </div>
                  <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <a
                      class="font-mono text-ink underline decoration-line underline-offset-4 hover:text-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
                      :href="githubFor(project.id)?.repository?.url"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {{ githubFor(project.id)?.repository?.owner }}/{{ githubFor(project.id)?.repository?.name }}
                    </a>
                    <span v-if="githubFor(project.id)?.remote && githubFor(project.id)?.repository">
                      {{ githubFor(project.id)?.repository?.defaultBranch }} updated {{ relativeCommitTime(githubFor(project.id)!.remote!.updatedAt) }}
                    </span>
                    <span v-if="remoteRelation(project, githubFor(project.id)!)" class="text-slate-400">
                      {{ remoteRelation(project, githubFor(project.id)!) }}
                    </span>
                  </div>
                  <ul v-if="githubFor(project.id)?.pullRequests?.items.length" class="mt-2 space-y-1.5">
                    <li v-for="pullRequest in githubFor(project.id)?.pullRequests?.items.slice(0, 2)" :key="pullRequest.number" class="min-w-0 text-xs">
                      <a class="flex min-w-0 gap-2 text-muted hover:text-ink focus:outline-none focus:ring-2 focus:ring-accent/30" :href="pullRequest.url" target="_blank" rel="noreferrer">
                        <span class="shrink-0 font-mono text-accent">#{{ pullRequest.number }}</span>
                        <span class="truncate" :title="pullRequest.title">{{ pullRequest.title }}</span>
                      </a>
                    </li>
                  </ul>
                </template>

                <p
                  v-else-if="githubFor(project.id) && githubFor(project.id)?.status !== 'available'"
                  class="mt-2 text-xs"
                  :class="['unauthenticated', 'timeout'].includes(githubFor(project.id)!.status) ? 'text-amber-200' : 'text-muted'"
                >
                  {{ githubUnavailableMessage(githubFor(project.id)!.status) }}
                </p>
                <p v-else-if="projects.githubStatus === 'unavailable'" class="mt-2 text-xs text-muted">
                  GitHub metadata is unavailable. Local status is unaffected.
                </p>
              </section>

              <section class="mt-4 border-t border-line/80 pt-3" :aria-label="`${project.name} Work Context`">
                <div class="flex items-center justify-between gap-3">
                  <p class="font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-slate-500">Work Context</p>
                  <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/40"
                    :aria-label="`Edit Work Context for ${project.name}`" @click="openWorkContext(project.id)">Edit</button>
                </div>
                <template v-if="hasWorkContext(workContextFor(project.id))">
                  <p v-if="workContextFor(project.id)?.currentFocus" class="mt-2 max-h-10 overflow-hidden break-words text-sm leading-5 text-ink">
                    {{ workContextFor(project.id)?.currentFocus }}
                  </p>
                  <ul v-if="pendingActions(workContextFor(project.id)).length" class="mt-2 space-y-1">
                    <li v-for="action in pendingActions(workContextFor(project.id)).slice(0, 2)" :key="action.id" class="flex min-w-0 gap-2 text-xs text-muted">
                      <span aria-hidden="true">○</span><span class="truncate" :title="action.text">{{ action.text }}</span>
                    </li>
                  </ul>
                  <p v-if="pendingActions(workContextFor(project.id)).length" class="mt-1 text-xs text-slate-500">
                    {{ pendingActions(workContextFor(project.id)).length }} pending · {{ completedActions(workContextFor(project.id)).length }} completed
                  </p>
                  <p v-if="workContextFor(project.id)?.blocker" class="mt-2 break-words rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-xs text-amber-200">
                    <span class="font-medium">User blocker:</span> {{ workContextFor(project.id)?.blocker }}
                  </p>
                  <time class="mt-2 block text-[11px] text-slate-500" :datetime="workContextFor(project.id)?.updatedAt">
                    Updated {{ relativeCommitTime(workContextFor(project.id)!.updatedAt) }}
                  </time>
                </template>
                <p v-else class="mt-2 text-xs text-muted">
                  {{ workContexts.status === 'loading' || workContexts.status === 'idle'
                    ? 'Loading Work Context...'
                    : workContexts.status === 'unavailable'
                      ? 'Work Context is unavailable. Detected status is unaffected.'
                      : 'No work context recorded.' }}
                </p>
              </section>

              <p class="mt-3 truncate border-t border-line/60 pt-3 font-mono text-xs text-muted" :title="project.path">
                {{ project.path }}
              </p>
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" class="min-h-10 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
                  :disabled="!canHandoff" :aria-label="`Codex Handoff for ${project.name}`" @click="openHandoff(project.id)">
                  Codex Handoff
                </button>
                <span class="text-xs text-muted">{{ canHandoff ? 'Preview and copy' : 'Waiting for current snapshot...' }}</span>
              </div>
            </li>
          </ul>

          <div v-else class="mt-6 grid min-h-40 place-items-center rounded-xl border border-dashed border-line bg-black/10 px-6 text-center">
            <div>
              <div class="mx-auto grid h-10 w-10 place-items-center rounded-lg border border-line bg-white/[0.025] text-muted" aria-hidden="true">
                <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                  <path d="M3.5 6.5h6l2 2H20.5v10h-17z" />
                  <path d="M3.5 8.5h17" />
                </svg>
              </div>
              <p class="mt-4 text-sm font-medium text-ink">{{ hasActiveView ? 'No matching projects.' : 'No projects discovered yet.' }}</p>
              <p class="mt-1 text-sm text-muted">
                {{ hasActiveView ? 'Try another search or clear the active filters.' : 'No Git repositories were found under the scan root.' }}
              </p>
              <button
                v-if="hasActiveView"
                class="mt-4 min-h-10 rounded-lg border border-line px-3.5 text-sm font-medium text-ink transition hover:border-slate-500 hover:bg-white/[0.04] active:translate-y-px focus:outline-none focus:ring-2 focus:ring-accent/30"
                type="button"
                @click="clearView"
              >
                Clear filters
              </button>
            </div>
          </div>

          <p v-if="projects.discovery" class="mt-4 text-right font-mono text-[11px] text-slate-600">
            Discovery {{ formatDuration(projects.discovery.durationMs) }} · Git {{ formatDuration(projects.discovery.gitDurationMs) }} · Runtime {{ formatDuration(projects.discovery.runtimeDurationMs) }}<template v-if="projects.githubOverview"> · GitHub {{ formatDuration(projects.githubOverview.durationMs) }}{{ projects.githubOverview.cached ? ' cached' : '' }}</template>
          </p>
        </section>
      </div>
    </main>
    <dialog ref="workContextDialog" aria-labelledby="work-context-title" aria-describedby="work-context-description"
      class="m-auto max-h-[92dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-xl border border-line bg-[#0d1218] p-5 text-ink shadow-panel backdrop:bg-black/70"
      @cancel.prevent="requestCloseWorkContext">
      <form v-if="editor.project.value" @submit.prevent="saveWorkContext">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">User-written · local only</p>
            <h2 id="work-context-title" class="mt-1 break-words text-lg font-semibold">Work Context · {{ editor.project.value.name }}</h2>
          </div>
          <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent" @click="requestCloseWorkContext">Close</button>
        </div>
        <p id="work-context-description" class="mt-2 text-xs text-muted">Record only the context needed to continue your work. It stays on this device.</p>

        <label for="current-focus" class="mt-5 block text-xs font-medium text-ink">Current focus</label>
        <textarea id="current-focus" v-model="editor.draft.value.currentFocus" :maxlength="WORK_CONTEXT_LIMITS.currentFocus" rows="2"
          placeholder="What are you building or changing?" class="mt-2 w-full resize-y rounded-lg border border-line bg-black/20 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40" />

        <fieldset class="mt-5">
          <div class="flex items-center justify-between gap-3">
            <legend class="text-xs font-medium text-ink">Next actions</legend>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink focus:ring-2 focus:ring-accent"
              :disabled="editor.draft.value.actions.length >= WORK_CONTEXT_LIMITS.actions" @click="editor.addAction">Add action</button>
          </div>
          <p v-if="!editor.draft.value.actions.length" class="mt-2 rounded-lg border border-dashed border-line px-3 py-4 text-xs text-muted">Add the next concrete step. Completed actions remain as recent history.</p>
          <div v-else class="mt-2 space-y-2">
            <div v-for="action in editor.draft.value.actions" :key="action.id" class="flex items-start gap-2 rounded-lg border border-line/80 p-2">
              <input v-model="action.completed" type="checkbox" class="mt-3 h-4 w-4 accent-emerald-400" :aria-label="`Mark action ${action.text || 'untitled'} complete`">
              <input v-model="action.text" :maxlength="WORK_CONTEXT_LIMITS.actionText" required class="min-h-10 min-w-0 flex-1 rounded-md border border-line bg-black/20 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40"
                :class="action.completed ? 'text-muted line-through' : 'text-ink'" aria-label="Action text" placeholder="Next action">
              <button type="button" class="min-h-10 shrink-0 rounded-md px-2 text-xs text-muted hover:text-rose-300 focus:ring-2 focus:ring-accent" :aria-label="`Delete action ${action.text || 'untitled'}`" @click="editor.removeAction(action.id)">Delete</button>
            </div>
          </div>
          <p v-if="editor.draft.value.actions.filter(action => action.completed).length" class="mt-2 text-xs text-muted">
            {{ editor.draft.value.actions.filter(action => action.completed).length }} completed action(s) retained.
          </p>
        </fieldset>

        <label for="work-blocker" class="mt-5 block text-xs font-medium text-ink">Blocker <span class="font-normal text-muted">· user-written, not Health</span></label>
        <textarea id="work-blocker" v-model="editor.draft.value.blocker" :maxlength="WORK_CONTEXT_LIMITS.blocker" rows="2"
          placeholder="What is blocking progress?" class="mt-2 w-full resize-y rounded-lg border border-line bg-black/20 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40" />

        <label for="work-notes" class="mt-5 block text-xs font-medium text-ink">Notes</label>
        <textarea id="work-notes" v-model="editor.draft.value.notes" :maxlength="WORK_CONTEXT_LIMITS.notes" rows="5"
          placeholder="Decisions, cautions, or state to remember next time." class="mt-2 w-full resize-y rounded-lg border border-line bg-black/20 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40" />

        <div class="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button type="submit" class="min-h-10 rounded-lg border border-accent/30 bg-accent/10 px-4 text-sm text-accent focus:ring-2 focus:ring-accent disabled:opacity-50"
            :disabled="editor.saveStatus.value === 'saving' || !workContextFormValid">{{ editor.saveStatus.value === 'saving' ? 'Saving...' : 'Save Work Context' }}</button>
          <button type="button" class="min-h-10 rounded-lg border border-line px-4 text-sm text-ink focus:ring-2 focus:ring-accent" @click="requestCloseWorkContext">Cancel</button>
          <button v-if="workContextFor(editor.project.value.id)" type="button" class="min-h-10 rounded-lg px-3 text-xs text-muted hover:text-rose-300 focus:ring-2 focus:ring-accent" @click="clearWorkContext">Clear context</button>
          <p role="status" aria-live="polite" class="text-xs text-muted">
            {{ editor.saveStatus.value === 'saved' ? 'Saved locally' : editor.saveStatus.value === 'failed' ? 'Save failed. Your draft is still here.' : editor.isDirty.value ? 'Unsaved changes' : '' }}
          </p>
        </div>
      </form>
    </dialog>
    <dialog ref="handoffDialog" aria-labelledby="handoff-title" aria-describedby="handoff-description"
      class="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-xl border border-line bg-[#0d1218] p-5 text-ink shadow-panel backdrop:bg-black/70"
      @cancel.prevent="closeHandoff">
      <template v-if="handoff.preview.value">
        <div class="flex items-start justify-between gap-3">
          <h2 id="handoff-title" class="min-w-0 break-words text-lg font-semibold">Codex Handoff · {{ handoff.preview.value.name }}</h2>
          <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent" @click="closeHandoff">Close</button>
        </div>
        <p id="handoff-description" class="mt-2 text-xs text-muted">Review this captured snapshot, then copy it into a new Codex task. Nothing is sent automatically.</p>
        <label for="handoff-preview" class="mt-4 block text-xs text-muted">Prompt preview</label>
        <textarea id="handoff-preview" readonly :value="handoff.preview.value.text"
          class="mt-2 h-[50dvh] w-full min-w-0 resize-y rounded-lg border border-line bg-black/20 p-3 font-mono text-xs leading-6 focus:outline-none focus:ring-2 focus:ring-accent/40" />
        <div class="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" class="min-h-10 rounded-lg border border-accent/30 bg-accent/10 px-4 text-sm text-accent focus:ring-2 focus:ring-accent disabled:opacity-50"
            :disabled="handoff.copyStatus.value === 'copying'" @click="copyHandoff">Copy prompt</button>
          <p role="status" aria-live="polite" class="text-xs text-muted">{{ handoff.copyStatus.value === 'copied' ? 'Copied' : handoff.copyStatus.value === 'failed' ? 'Copy failed. Select the preview text and copy manually.' : handoff.copyStatus.value === 'copying' ? 'Copying...' : '' }}</p>
        </div>
      </template>
    </dialog>
  </div>
</template>
