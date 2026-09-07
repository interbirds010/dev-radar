<script setup lang="ts">
const agent = useAgentStore()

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

onMounted(() => agent.startPolling())
onBeforeUnmount(() => agent.stopPolling())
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

      <div class="grid gap-5 lg:grid-cols-[0.78fr_1.22fr]">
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
            <span class="rounded-md border border-line bg-black/10 px-2.5 py-1 font-mono text-xs text-muted">0 found</span>
          </div>

          <div class="mt-10 grid min-h-40 place-items-center rounded-xl border border-dashed border-line bg-black/10 px-6 text-center">
            <div>
              <div class="mx-auto grid h-10 w-10 place-items-center rounded-lg border border-line bg-white/[0.025] text-muted" aria-hidden="true">
                <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                  <path d="M3.5 6.5h6l2 2H20.5v10h-17z" />
                  <path d="M3.5 8.5h17" />
                </svg>
              </div>
              <p class="mt-4 text-sm font-medium text-ink">No projects discovered yet.</p>
              <p class="mt-1 text-sm text-muted">Local project discovery arrives in Batch 1.</p>
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
