<script setup lang="ts">
const agent = useAgentStore()
const projects = useProjectsStore()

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

onMounted(() => agent.startPolling())
onBeforeUnmount(() => agent.stopPolling())

watch(
  () => agent.status,
  (status, previousStatus) => {
    if (status === 'connected' && previousStatus !== 'connected') void projects.loadProjects()
    if (status === 'disconnected') projects.markUnavailable()
  },
)
</script>

<template>
  <div class="min-h-screen">
    <header class="border-b border-line/80">
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <div class="flex items-center gap-3">
          <div class="grid h-8 w-8 place-items-center rounded-lg border border-accent/30 bg-accent/10" aria-hidden="true">
            <svg class="h-4 w-4 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M4 15.5 8 11l3 3 5-6 4 4.5" />
              <path d="M4 20h16" />
            </svg>
          </div>
          <span class="text-sm font-semibold tracking-wide text-ink">DevRadar</span>
        </div>
        <span class="font-mono text-xs uppercase tracking-[0.16em] text-muted">Local only</span>
      </div>
    </header>

    <main class="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
      <section class="mb-12 max-w-2xl">
        <p class="mb-3 font-mono text-xs uppercase tracking-[0.2em] text-accent">Control center</p>
        <h1 class="text-3xl font-semibold tracking-[-0.035em] text-ink sm:text-4xl">Local development, in view.</h1>
        <p class="mt-4 max-w-xl text-base leading-7 text-muted">See the health of your local workspace from one quiet, focused dashboard.</p>
      </section>

      <div class="grid gap-5 lg:grid-cols-[0.72fr_1.28fr]">
        <section class="rounded-2xl border border-line bg-panel/90 p-6 shadow-panel" aria-labelledby="agent-status-heading">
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

        <section class="min-h-72 rounded-2xl border border-line bg-panel/90 p-6 shadow-panel" aria-labelledby="projects-heading">
          <div class="flex items-center justify-between gap-4">
            <div>
              <p class="font-mono text-xs uppercase tracking-[0.18em] text-muted">Workspace</p>
              <h2 id="projects-heading" class="mt-2 text-lg font-medium text-ink">Projects</h2>
            </div>
            <span class="rounded-md border border-line bg-black/10 px-2.5 py-1 font-mono text-xs text-muted">
              {{ projects.discovery?.projects.length ?? 0 }} found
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
              @click="projects.loadProjects(true)"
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

          <ul v-else-if="projects.discovery?.projects.length" class="mt-4 space-y-3" aria-label="Discovered projects">
            <li
              v-for="project in projects.discovery.projects"
              :key="project.id"
              class="rounded-xl border border-line bg-black/10 px-4 py-4"
            >
              <div class="flex items-start justify-between gap-4">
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

                <div class="flex shrink-0 flex-wrap justify-end gap-2">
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

              <p class="mt-3 truncate border-t border-line/60 pt-3 font-mono text-xs text-muted" :title="project.path">
                {{ project.path }}
              </p>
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
              <p class="mt-4 text-sm font-medium text-ink">No projects discovered yet.</p>
              <p class="mt-1 text-sm text-muted">No Git repositories were found under the scan root.</p>
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
