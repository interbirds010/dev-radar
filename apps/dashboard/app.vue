<script setup lang="ts">
import { WORK_CONTEXT_LIMITS, type GitChangedFileSummary, type GitFileStatus, type GitHubSummary, type GitPushBlocker, type GitRevertBlocker, type ProjectHealthSummary, type ProjectOverview, type SeenStateInput, type WorkContext } from '@dev-radar/shared'
import { handoffReady } from './utils/handoff'
import { useHandoff } from './composables/useHandoff'
import { useWorkContextEditor } from './composables/useWorkContextEditor'
import { useRecentCommits } from './composables/useRecentCommits'
import { useQuickActions } from './composables/useQuickActions'
import { useSafeGitRevert } from './composables/useSafeGitRevert'
import { useSafeGitPush } from './composables/useSafeGitPush'
import { buildPersonalWorkOverview } from './utils/work-overview'
import { buildAttentionQueue, type AttentionQueueItem, type AttentionReasonSource } from './utils/attention-queue'
import { buildSeenStateInput, compareSeenState, createSeenStateSession, type SeenStateSession as DetailSeenStateSession } from './utils/seen-state'
import { buildProjectActivity, buildProjectPulse, type ProjectActivityCategory, type ProjectPulseItem } from './utils/project-activity'
import { selectRecentDevelopmentActivity, type ActivityLevel } from './utils/project-activity-signal'
import {
  selectProjects,
  summarizeGitHub,
  summarizeProjects,
  type ProjectFilter,
  type ProjectSort,
} from './utils/project-overview'

const agent = useAgentStore()
const projects = useProjectsStore()
const workContexts = useWorkContextsStore()
const seenStates = useSeenStatesStore()
const searchQuery = ref('')
const activeFilter = ref<ProjectFilter>('all')
const sortBy = ref<ProjectSort>('health')
const handoff = useHandoff()
const handoffDialog = ref<HTMLDialogElement | null>(null)
const workContextDialog = ref<HTMLDialogElement | null>(null)
const changesDialog = ref<HTMLDialogElement | null>(null)
const changesProject = ref<ProjectOverview | null>(null)
const detailDialog = ref<HTMLDialogElement | null>(null)
const revertDialog = ref<HTMLDialogElement | null>(null)
const pushDialog = ref<HTMLDialogElement | null>(null)
const detailProjectId = ref<string | null>(null)
const detailSeenSession = ref<DetailSeenStateSession | null>(null)
const recentCommits = useRecentCommits()
const quickActions = useQuickActions()
const safeRevert = useSafeGitRevert()
const safePush = useSafeGitPush()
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
const detailProject = computed(() => allProjects.value.find(project => project.id === detailProjectId.value) ?? null)
const detailPulse = computed(() => detailProject.value
  ? buildProjectPulse(detailProject.value, healthFor(detailProject.value.id), detailSeenSession.value?.baseline)
  : [])
const detailActivity = computed(() => detailProject.value
  ? buildProjectActivity({
      commits: recentCommits.response.value?.status === 'available' ? recentCommits.response.value.commits : [],
      github: githubFor(detailProject.value.id),
      seen: detailSeenSession.value?.baseline,
    })
  : [])
const githubByRepositoryId = computed(() => new Map(
  (projects.githubOverview?.projects ?? []).map((summary) => [summary.repositoryId, summary]),
))
const healthByRepositoryId = computed(() => new Map(
  (projects.healthOverview?.projects ?? []).map((summary) => [summary.repositoryId, summary]),
))
const workContextByRepositoryId = computed(() => new Map(workContexts.contexts.map(context => [context.projectId, context])))
const seenStateByRepositoryId = computed(() => new Map(seenStates.states.map(state => [state.projectId, state])))
const seenChangesByRepositoryId = computed(() => new Map(allProjects.value.map(project => [project.id, seenChangesFor(project)])))
const attentionQueue = computed(() => buildAttentionQueue(
  allProjects.value,
  healthByRepositoryId.value,
  githubByRepositoryId.value,
  workContextByRepositoryId.value,
  seenChangesByRepositoryId.value,
))
const recentDevelopmentActivity = computed(() => selectRecentDevelopmentActivity(
  allProjects.value,
  projects.lastUpdatedAt ?? new Date(),
  5,
))
const workOverview = computed(() => buildPersonalWorkOverview(allProjects.value, workContexts.contexts, healthByRepositoryId.value))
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
  { value: 'all', label: '전체', count: overview.value.total },
  { value: 'healthy', label: '정상', count: filterCount('healthy') },
  { value: 'attention', label: '확인 필요', count: filterCount('attention') },
  { value: 'unknown', label: '확인 불가', count: filterCount('unknown') },
  { value: 'running', label: '실행 중', count: overview.value.running },
  { value: 'changes', label: '변경 사항', count: overview.value.changes },
])

const statusLabel = computed(() => {
  if (agent.status === 'connected') return '연결됨'
  if (agent.status === 'disconnected') return '연결 끊김'
  return '확인 중'
})

const statusMessage = computed(() => {
  if (agent.status === 'connected') {
    return `로컬 에이전트 v${agent.health?.version ?? '0.1.0'}가 응답하고 있습니다.`
  }
  if (agent.status === 'disconnected') {
    return '프로젝트를 확인하려면 로컬 에이전트를 실행하세요.'
  }
  return '로컬 에이전트를 찾고 있습니다.'
})

const relativeTimeFormatter = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' })

function branchLabel(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  if (!project.git.available) return 'Git 확인 불가'
  if (project.git.detached) return `분리된 HEAD · ${project.git.head?.shortSha ?? 'HEAD 없음'}`
  return project.git.branch ?? '첫 커밋 전'
}

function changeCount(project: NonNullable<typeof projects.discovery>['projects'][number]): number {
  const tree = project.git.workingTree
  return tree?.files?.length ?? (tree ? tree.staged + tree.modified + tree.untracked + tree.conflicted : 0)
}

function changedFiles(project: ProjectOverview): GitChangedFileSummary[] {
  return project.git.workingTree?.files ?? []
}

function openChanges(project: ProjectOverview): void {
  if (!changedFiles(project).length) return
  changesProject.value = project
  nextTick(() => changesDialog.value?.showModal())
}

function closeChanges(): void {
  changesDialog.value?.close()
  changesProject.value = null
}

async function openProjectDetail(project: ProjectOverview): Promise<void> {
  quickActions.reset()
  detailProjectId.value = project.id
  detailSeenSession.value = createSeenStateSession(
    seenStateByRepositoryId.value.get(project.id) ?? null,
    currentSeenState(project),
  )
  void recentCommits.load(project.id)
  await nextTick()
  detailDialog.value?.showModal()
}

function closeProjectDetail(): void {
  const projectId = detailProjectId.value
  const snapshot = detailSeenSession.value?.current
  detailDialog.value?.close()
  detailProjectId.value = null
  detailSeenSession.value = null
  recentCommits.reset()
  quickActions.reset()
  safeRevert.reset()
  safePush.reset()
  if (projectId && snapshot && seenStates.status !== 'unavailable') void seenStates.save(projectId, snapshot).catch(() => undefined)
}

async function openRevertPreview(projectId: string, targetCommitSha: string): Promise<void> {
  safeRevert.reset()
  await nextTick()
  revertDialog.value?.showModal()
  await safeRevert.load(projectId, targetCommitSha)
}

function closeRevertPreview(): void {
  if (safeRevert.executeStatus.value === 'running') return
  revertDialog.value?.close()
  safeRevert.reset()
}

async function executeRevert(): Promise<void> {
  const projectId = safeRevert.preview.value?.projectId
  const result = await safeRevert.execute()
  if (!result || !projectId) return
  await projects.loadProjects(true)
  await recentCommits.load(projectId)
}

async function openPushPreview(projectId: string): Promise<void> {
  safePush.reset()
  await nextTick()
  pushDialog.value?.showModal()
  await safePush.load(projectId)
}

function closePushPreview(): void {
  if (safePush.executeStatus.value === 'running') return
  pushDialog.value?.close()
  safePush.reset()
}

async function openPushAfterRevert(): Promise<void> {
  const projectId = safeRevert.preview.value?.projectId
  if (!projectId) return
  closeRevertPreview()
  await openPushPreview(projectId)
}

async function executePush(): Promise<void> {
  const projectId = safePush.preview.value?.projectId
  const result = await safePush.execute()
  if (!result || !projectId) return
  await projects.loadProjects(true)
  await projects.loadGitHub(true)
  await projects.loadHealth()
  await recentCommits.load(projectId)
}

function revertBlockerLabel(blocker: GitRevertBlocker): string {
  if (blocker === 'operation_in_progress') return '다른 Git 작업이 진행 중입니다.'
  if (blocker === 'detached_head') return 'Detached HEAD 상태입니다.'
  if (blocker === 'git_conflict') return 'Git conflict가 남아 있습니다.'
  return 'Working tree가 clean하지 않습니다.'
}

function pushBlockerLabel(blocker: GitPushBlocker): string {
  const labels: Record<GitPushBlocker, string> = {
    git_unavailable: 'Git 상태를 확인할 수 없습니다.',
    detached_head: 'Detached HEAD 상태입니다.',
    dirty_working_tree: 'Working tree가 clean하지 않습니다.',
    git_conflict: 'Git conflict가 남아 있습니다.',
    operation_in_progress: '다른 Git 작업이 진행 중입니다.',
    upstream_missing: '현재 branch에 upstream이 없습니다.',
    remote_unavailable: '원격 branch 상태를 확인할 수 없습니다.',
    remote_branch_missing: '설정된 원격 branch가 없습니다.',
    nothing_to_push: 'GitHub에 반영할 local commit이 없습니다.',
    local_behind: '원격 branch보다 뒤에 있습니다.',
    push_not_fast_forward: 'Fast-forward 관계가 아닙니다.',
  }
  return labels[blocker]
}

function pushStatusLabel(project: ProjectOverview): string {
  if (!project.git.available) return 'Git 확인 불가'
  if (!project.git.upstream) return 'upstream 없음'
  const { name, ahead, behind } = project.git.upstream
  if (behind > 0 && ahead > 0) return `${name}과 diverged · 앞섬 ${ahead}, 뒤처짐 ${behind}`
  if (behind > 0) return `${name}보다 ${behind} commit 뒤처짐`
  if (ahead > 0) return `${name}보다 ${ahead} commit 앞섬`
  return `${name}과 동기화됨`
}

function canOpenPush(project: ProjectOverview): boolean {
  return Boolean(project.git.available && project.git.branch && !project.git.detached
    && project.git.workingTree?.clean && project.git.upstream
    && project.git.upstream.ahead > 0 && project.git.upstream.behind === 0)
}

function runQuickAction(action: 'vscode' | 'folder' | 'terminal' | 'runtime-url' | 'github'): void {
  if (detailProject.value) void quickActions.run(detailProject.value.id, action)
}

function copyDetailPath(): void {
  if (detailProject.value) void quickActions.copyPath(detailProject.value.path, text => navigator.clipboard.writeText(text))
}

function currentSeenState(project: ProjectOverview): SeenStateInput {
  return buildSeenStateInput(project, healthFor(project.id), githubFor(project.id))
}

function seenChangesFor(project: ProjectOverview) {
  if (seenStates.status !== 'ready') return []
  return compareSeenState(seenStateByRepositoryId.value.get(project.id) ?? null, currentSeenState(project))
}

function openAttentionProject(item: AttentionQueueItem): void {
  const project = allProjects.value.find(project => project.id === item.projectId)
  if (project) void openProjectDetail(project)
}

function openActivityProject(projectId: string): void {
  const project = allProjects.value.find(project => project.id === projectId)
  if (project) void openProjectDetail(project)
}

function attentionCategoryLabel(item: AttentionQueueItem): string {
  if (!item.category) return 'Project'
  return { frontend: 'Frontend', fullstack: 'Fullstack', backend: 'Backend', agent: 'Agent', tool: 'Tool', automation: 'Automation' }[item.category] ?? 'Project'
}

function attentionTone(tier: AttentionQueueItem['tier']): string {
  if (tier === 'automatic') return 'border-amber-300/25 bg-amber-300/[0.045] hover:border-amber-300/45'
  if (tier === 'seen') return 'border-sky-300/20 bg-sky-300/[0.035] hover:border-sky-300/40'
  return 'border-violet-300/25 bg-violet-300/[0.045] hover:border-violet-300/45'
}

function attentionSourceLabel(source: AttentionReasonSource): string {
  return { automatic: '자동 감지', seen: '새 변화', user: '사용자 기록 · 막힌 점' }[source]
}

function attentionSourceTone(source: AttentionReasonSource): string {
  if (source === 'automatic') return 'text-amber-200'
  if (source === 'seen') return 'text-sky-200'
  return 'text-violet-200'
}

function seenAtLabel(timestamp: string): string {
  return new Date(timestamp).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function pulseValue(item: ProjectPulseItem): string {
  return item.kind === 'seen' && detailSeenSession.value?.baseline ? seenAtLabel(item.value) : item.value
}

function pulseTone(item: ProjectPulseItem): string {
  if (item.tone === 'positive') return 'border-accent/20 bg-accent/[0.045] text-accent'
  if (item.tone === 'attention') return 'border-amber-300/20 bg-amber-300/[0.05] text-amber-100'
  if (item.tone === 'unknown') return 'border-slate-400/15 bg-white/[0.02] text-slate-300'
  return 'border-line bg-black/15 text-ink'
}

function activityCategoryLabel(category: ProjectActivityCategory): string {
  return { git_commit: 'Commit', github_ci: 'GitHub CI', github_review: 'Review', seen: 'Seen' }[category]
}

function activityCategoryTone(category: ProjectActivityCategory): string {
  if (category === 'git_commit') return 'border-accent/20 bg-accent/[0.07] text-accent'
  if (category === 'github_ci') return 'border-violet-300/20 bg-violet-300/[0.07] text-violet-200'
  if (category === 'github_review') return 'border-amber-300/20 bg-amber-300/[0.07] text-amber-200'
  return 'border-sky-300/20 bg-sky-300/[0.07] text-sky-200'
}

function activityLevelLabel(level: ActivityLevel): string {
  return { active: '최근 활동 높음', recent: '최근 활동 있음', current: '현재 변경 있음', quiet: '활동 신호 약함', unknown: '확인 불가' }[level]
}

function activityLevelTone(level: ActivityLevel): string {
  if (level === 'active') return 'border-accent/25 bg-accent/[0.09] text-accent'
  if (level === 'recent') return 'border-sky-300/20 bg-sky-300/[0.07] text-sky-200'
  if (level === 'current') return 'border-violet-300/20 bg-violet-300/[0.07] text-violet-200'
  if (level === 'quiet') return 'border-line bg-white/[0.025] text-slate-300'
  return 'border-slate-400/15 bg-white/[0.02] text-muted'
}

function fileStatusLabel(status: GitFileStatus): string {
  return {
    modified: '수정됨', added: '추가됨', untracked: '추적 안 됨', staged: 'Staged', deleted: '삭제됨', conflicted: '충돌',
  }[status]
}

function fileStatusTone(status: GitFileStatus): string {
  if (status === 'conflicted') return 'border-rose-400/25 bg-rose-400/10 text-rose-200'
  if (status === 'deleted') return 'border-rose-300/20 bg-rose-300/[0.07] text-rose-300'
  if (status === 'untracked' || status === 'added') return 'border-accent/20 bg-accent/[0.07] text-accent'
  if (status === 'staged') return 'border-sky-300/20 bg-sky-300/[0.07] text-sky-200'
  return 'border-amber-300/20 bg-amber-300/[0.07] text-amber-200'
}

function categoryLabel(project: ProjectOverview): string | null {
  const category = project.identity?.category
  if (!category) return null
  return { frontend: 'Frontend', fullstack: 'Fullstack', backend: 'Backend', agent: 'Agent', tool: 'Tool', automation: 'Automation' }[category]
}

function categoryTone(project: ProjectOverview): string {
  const category = project.identity?.category
  if (category === 'frontend') return 'border-violet-300/20 bg-violet-300/[0.07] text-violet-200'
  if (category === 'fullstack') return 'border-sky-300/20 bg-sky-300/[0.07] text-sky-200'
  if (category === 'backend') return 'border-orange-300/20 bg-orange-300/[0.07] text-orange-200'
  if (category === 'agent') return 'border-fuchsia-300/20 bg-fuchsia-300/[0.07] text-fuchsia-200'
  if (category === 'automation') return 'border-cyan-300/20 bg-cyan-300/[0.07] text-cyan-200'
  return 'border-line bg-white/[0.025] text-muted'
}

function changeSummary(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  const tree = project.git.workingTree
  if (!tree) return 'Git 상태 확인 불가'
  if (tree.clean) return '변경 없음'

  return [
    tree.staged ? `스테이징 ${tree.staged}` : '',
    tree.modified ? `수정 ${tree.modified}` : '',
    tree.untracked ? `추적 안 됨 ${tree.untracked}` : '',
    tree.conflicted ? `충돌 ${tree.conflicted}` : '',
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
    : '방금'
}

function completedTimeLabel(timestamp: string): string {
  const completedAt = new Date(timestamp)
  const now = new Date()
  const time = completedAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  if (completedAt.toDateString() === now.toDateString()) return `오늘 ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (completedAt.toDateString() === yesterday.toDateString()) return `어제 ${time}`
  return completedAt.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function workContextEmptyLabel(emptyLabel: string): string {
  if (workContexts.status === 'loading' || workContexts.status === 'idle') return '작업 문맥을 불러오는 중입니다.'
  if (workContexts.status === 'unavailable') return '작업 문맥을 불러올 수 없습니다.'
  return emptyLabel
}

function runtimeLabel(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  return runtimeStatusLabel(project.runtime.status)
}

function runtimeStatusLabel(status: ProjectOverview['runtime']['status']): string {
  if (status === 'running') return '실행 중'
  if (status === 'unknown') return '확인 불가'
  return '중지됨'
}

function processLabel(project: NonNullable<typeof projects.discovery>['projects'][number]): string {
  const process = project.runtime.processes[0]
  if (!process) return ''
  const extra = project.runtime.processes.length - 1
  return `${process.executable ?? '프로세스'} · PID ${process.pid}${extra ? ` · +${extra}` : ''}`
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
  if (editor.isDirty.value && !window.confirm('저장하지 않은 작업 문맥 변경을 취소할까요?')) return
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
  if (!editor.project.value || !window.confirm('이 프로젝트의 작업 문맥을 모두 비울까요?')) return
  editor.saveStatus.value = 'saving'
  try {
    await workContexts.remove(editor.project.value.id)
    workContextDialog.value?.close()
    editor.close()
  } catch { editor.saveStatus.value = 'failed' }
}

async function refreshAll(): Promise<void> {
  await agent.checkHealth()
  if (agent.status !== 'connected') return
  await Promise.all([projects.loadProjects(true), workContexts.load(), seenStates.load()])
}

function healthTone(health: ProjectHealthSummary | undefined): string {
  if (health?.status === 'healthy') return 'border-accent/20 bg-accent/[0.07] text-accent'
  if (health?.status === 'attention') return 'border-amber-300/20 bg-amber-300/[0.08] text-amber-200'
  return 'border-slate-400/20 bg-slate-400/[0.07] text-slate-300'
}

function incompleteCoverage(health: ProjectHealthSummary): string | null {
  const source = health.coverage.find(({ status }) => ['unavailable', 'stale', 'partial'].includes(status))
  if (!source) return null
  const sourceLabel = { 'local-git': '로컬 Git', runtime: '실행 상태', github: 'GitHub' }[source.source]
  const statusLabel = source.status === 'stale' ? '정보가 오래됨' : source.status === 'partial' ? '일부만 확인됨' : '확인 불가'
  return `${sourceLabel} · ${statusLabel}`
}

function ciLabel(github: GitHubSummary): string {
  if (!github.ci) return 'CI 확인 불가'
  if (github.ci.status === 'passing') return 'CI 통과'
  if (github.ci.status === 'failing') return 'CI 실패'
  if (github.ci.status === 'running') return 'CI 실행 중'
  if (github.ci.status === 'none') return '워크플로 없음'
  return 'CI 확인 불가'
}

function healthLabel(health: ProjectHealthSummary | undefined): string {
  if (health?.status === 'healthy') return '정상'
  if (health?.status === 'attention') return '확인 필요'
  if (projects.healthStatus === 'loading') return '평가 중'
  return '확인 불가'
}

function healthReason(health: ProjectHealthSummary): string {
  if (health.status === 'healthy') return '확인할 문제가 없습니다.'
  if (health.status === 'unknown') return '필요한 상태 정보를 충분히 확인하지 못했습니다.'
  const messages: Record<string, string> = {
    git_conflict: 'Git 충돌을 해결해야 합니다.',
    github_ci_failing: 'GitHub CI가 실패했습니다.',
    github_review_requested: '검토 요청된 Pull Request가 있습니다.',
    local_tracking_behind: '로컬 브랜치가 tracking 브랜치보다 뒤에 있습니다.',
    local_git_unavailable: '로컬 Git 상태를 확인할 수 없습니다.',
    runtime_unknown: '프로젝트 실행 상태를 확인할 수 없습니다.',
    working_tree_dirty: '커밋하지 않은 로컬 변경 사항이 있습니다.',
  }
  return messages[health.issues[0]?.code ?? ''] ?? '확인이 필요한 항목이 있습니다.'
}

function healthIssueTitle(code: string): string {
  return {
    git_conflict: 'Git 충돌 해결', github_ci_failing: '실패한 CI 수정', github_review_requested: '검토 요청 확인',
    local_tracking_behind: '뒤처진 로컬 브랜치 확인', local_git_unavailable: '로컬 Git 확인 불가',
    runtime_unknown: '실행 상태 확인 불가', working_tree_dirty: '로컬 변경 사항 확인',
  }[code] ?? '상태 확인 필요'
}

function severityLabel(severity: string): string {
  return { critical: '긴급', high: '높음', medium: '보통', low: '낮음' }[severity] ?? severity
}

function githubUnavailableMessageKo(status: GitHubSummary['status']): string {
  if (status === 'unsupported') return '연결된 GitHub 저장소가 없습니다. 로컬 상태는 계속 확인합니다.'
  if (status === 'unauthenticated') return 'GitHub 인증이 필요합니다. 로컬 상태는 계속 확인합니다.'
  if (status === 'timeout') return 'GitHub 확인 시간이 초과되었습니다. 로컬 상태는 계속 확인합니다.'
  return 'GitHub 정보를 확인할 수 없습니다. 로컬 상태는 계속 확인합니다.'
}

function remoteRelation(
  project: NonNullable<typeof projects.discovery>['projects'][number],
  github: GitHubSummary,
): string | null {
  if (!github.repository || !github.remote || !project.git.head) return null
  if (project.git.branch === github.repository.defaultBranch) {
    return project.git.head.sha === github.remote.defaultBranchSha
      ? '로컬 HEAD와 일치'
      : '원격 HEAD가 로컬과 다름'
  }
  return `기본 브랜치 HEAD ${github.remote.defaultBranchSha.slice(0, 7)}`
}

function clearView(): void {
  searchQuery.value = ''
  activeFilter.value = 'all'
}

async function revealProject(projectId: string): Promise<void> {
  clearView()
  await nextTick()
  document.getElementById(`project-${projectId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

onMounted(() => agent.startPolling())
onBeforeUnmount(() => agent.stopPolling())

watch(
  () => agent.status,
  (status, previousStatus) => {
    if (status === 'connected' && previousStatus !== 'connected') {
      void projects.loadProjects()
      void workContexts.load()
      void seenStates.load()
    }
    if (status === 'disconnected') {
      projects.markUnavailable()
      workContexts.markUnavailable()
      seenStates.markUnavailable()
    }
  },
)
</script>

<template>
  <div class="min-h-screen">
    <header class="border-b border-line/80">
      <div class="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-5 py-2 sm:px-8">
        <div class="flex items-center gap-3">
          <div class="grid h-8 w-8 place-items-center rounded-lg border border-accent/30 bg-accent/10" aria-hidden="true">
            <svg class="h-4 w-4 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M4 15.5 8 11l3 3 5-6 4 4.5" />
              <path d="M4 20h16" />
            </svg>
          </div>
          <span class="text-sm font-semibold tracking-wide text-ink">DevRadar</span>
        </div>
        <div
          class="flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5"
          :class="agent.status === 'disconnected' ? 'border-rose-400/30 bg-rose-400/[0.08]' : 'border-line bg-black/10'"
          :title="statusMessage"
        >
          <div class="min-w-0 text-right">
            <span class="flex items-center justify-end gap-1.5 text-xs font-medium" :class="agent.status === 'connected' ? 'text-accent' : agent.status === 'disconnected' ? 'text-rose-300' : 'text-muted'" role="status" aria-live="polite">
              <span class="h-1.5 w-1.5 rounded-full" :class="agent.status === 'connected' ? 'bg-accent' : agent.status === 'disconnected' ? 'bg-rose-300' : 'animate-pulse bg-muted'" aria-hidden="true" />
              Agent {{ statusLabel }}
            </span>
            <time v-if="agent.lastCheckedAt" class="mt-0.5 block text-[10px] text-slate-500" :datetime="agent.lastCheckedAt.toISOString()">
              마지막 확인 {{ agent.lastCheckedAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) }}
            </time>
          </div>
          <button type="button" class="min-h-8 rounded-md border border-line px-2 text-[11px] text-ink hover:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/40" @click="refreshAll">
            새로고침
          </button>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-7xl px-5 py-10 sm:px-8 sm:py-14">
      <section class="mb-8 max-w-2xl">
        <p class="mb-3 font-mono text-xs uppercase tracking-[0.2em] text-accent">개발 관제</p>
        <h1 class="text-3xl font-semibold tracking-[-0.035em] text-ink sm:text-4xl">개발 작업을 한눈에.</h1>
        <p class="mt-4 max-w-xl text-base leading-7 text-muted">로컬 프로젝트의 자동 감지 상태와 작업 문맥을 한곳에서 확인하세요.</p>
      </section>

      <section v-if="projects.discovery" class="mb-5 overflow-hidden rounded-2xl border border-line bg-panel/75" aria-label="작업 공간 요약">
        <dl class="grid grid-cols-2 divide-x divide-y divide-line sm:grid-cols-5 sm:divide-y-0">
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">프로젝트</dt>
            <dd class="mt-1 font-mono text-2xl font-medium text-ink">{{ overview.total }}</dd>
          </div>
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">실행 중</dt>
            <dd class="mt-1 font-mono text-2xl font-medium text-accent">{{ overview.running }}</dd>
          </div>
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">변경 있음</dt>
            <dd class="mt-1 font-mono text-2xl font-medium" :class="overview.changes ? 'text-amber-200' : 'text-ink'">{{ overview.changes }}</dd>
          </div>
          <div class="p-4 sm:p-5">
            <dt class="text-xs text-muted">확인 필요</dt>
            <dd class="mt-1 font-mono text-2xl font-medium" :class="overview.attention ? 'text-amber-200' : 'text-ink'">{{ overview.attention }}</dd>
          </div>
          <div class="col-span-2 p-4 sm:col-span-1 sm:p-5">
            <dt class="text-xs text-muted">수신 포트</dt>
            <dd class="mt-1 font-mono text-2xl font-medium text-ink">{{ overview.listeningPorts }}</dd>
          </div>
        </dl>
        <div
          v-if="projects.githubStatus === 'ready'"
          class="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-xs text-muted sm:px-5"
        >
          <span class="font-medium text-ink">GitHub 확인 항목</span>
          <span>리뷰 요청 <strong class="ml-1 font-mono font-medium" :class="githubMetrics.reviewRequests ? 'text-amber-200' : 'text-ink'">{{ githubMetrics.reviewRequests }}</strong></span>
          <span>CI 실패 <strong class="ml-1 font-mono font-medium" :class="githubMetrics.failingCi ? 'text-rose-300' : 'text-ink'">{{ githubMetrics.failingCi }}</strong></span>
          <span class="ml-auto hidden font-mono text-slate-600 sm:inline">GitHub 저장소 {{ githubMetrics.repositories }}개</span>
        </div>
        <div v-else-if="projects.githubStatus === 'loading'" class="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
          로컬 상태와 별도로 GitHub 정보를 불러오는 중입니다...
        </div>
      </section>

      <section v-if="projects.discovery" class="mb-5 rounded-2xl border border-line bg-panel/90 p-4 shadow-panel sm:p-5" aria-labelledby="attention-queue-heading">
        <div class="flex items-start justify-between gap-4">
          <div>
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-200">Actionable attention</p>
            <h2 id="attention-queue-heading" class="mt-1 text-lg font-semibold text-ink">지금 확인할 프로젝트</h2>
            <p class="mt-1 text-xs leading-5 text-muted">자동 감지 문제, 새 변화, 사용자가 기록한 막힌 점 순으로 정리합니다.</p>
          </div>
          <span class="shrink-0 rounded-full border border-line bg-black/10 px-2.5 py-1 font-mono text-xs" :class="attentionQueue.length ? 'text-amber-200' : 'text-muted'">
            {{ attentionQueue.length }}개
          </span>
        </div>

        <div v-if="attentionQueue.length" class="mt-4 grid auto-cols-[minmax(17rem,88%)] grid-flow-col gap-3 overflow-x-auto pb-2 [scroll-snap-type:x_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:auto-cols-auto lg:grid-flow-row lg:grid-cols-3 lg:overflow-visible lg:pb-0">
          <button
            v-for="item in attentionQueue"
            :key="item.projectId"
            type="button"
            class="min-w-0 rounded-xl border p-3.5 text-left transition [scroll-snap-align:start] focus:outline-none focus:ring-2 focus:ring-accent/40"
            :class="attentionTone(item.tier)"
            :aria-label="`${item.projectName} 프로젝트 상세 열기: ${item.primaryReason.label}`"
            @click="openAttentionProject(item)"
          >
            <span class="flex items-start justify-between gap-3">
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-ink">{{ item.projectName }}</span>
                <span class="mt-1 block truncate text-[11px] text-muted">
                  {{ attentionCategoryLabel(item) }}<template v-if="item.stack.length"> · {{ item.stack.join(' · ') }}</template>
                </span>
              </span>
              <span class="shrink-0 rounded-md border border-line/80 bg-black/15 px-2 py-1 text-[10px]" :class="item.runtimeStatus === 'running' ? 'text-accent' : item.runtimeStatus === 'unknown' ? 'text-amber-200' : 'text-slate-400'">
                {{ runtimeStatusLabel(item.runtimeStatus) }}
              </span>
            </span>

            <span class="mt-3 block text-[10px] font-medium" :class="attentionSourceTone(item.primaryReason.source)">{{ attentionSourceLabel(item.primaryReason.source) }}</span>
            <span class="mt-1 block break-words text-sm leading-5 text-ink">{{ item.primaryReason.label }}</span>

            <span v-if="item.additionalReasons.length" class="mt-2 block space-y-1 border-t border-line/60 pt-2">
              <span v-for="reason in item.additionalReasons" :key="reason.key" class="flex min-w-0 items-start gap-2 text-[11px] leading-4 text-muted">
                <span class="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" :class="reason.source === 'automatic' ? 'bg-amber-300' : reason.source === 'seen' ? 'bg-sky-300' : 'bg-violet-300'" aria-hidden="true" />
                <span class="min-w-0 break-words"><span :class="attentionSourceTone(reason.source)">{{ attentionSourceLabel(reason.source) }}</span> · {{ reason.label }}</span>
              </span>
            </span>
            <span v-if="item.seenChangeCount" class="mt-2 block font-mono text-[10px] text-sky-200/80">새 변화 {{ item.seenChangeCount }}건</span>
          </button>
        </div>
        <p v-else class="mt-4 rounded-xl border border-line/80 bg-black/10 px-3.5 py-3 text-xs text-muted">
          지금 바로 확인할 신호가 없습니다.
        </p>
      </section>

      <section v-if="projects.discovery" class="mb-5 rounded-2xl border border-accent/20 bg-panel/90 p-4 shadow-panel sm:p-5" aria-labelledby="recent-development-activity-heading">
        <div class="flex items-start justify-between gap-4">
          <div>
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">Automatic activity · priority 아님</p>
            <h2 id="recent-development-activity-heading" class="mt-1 text-lg font-semibold text-ink">최근 개발 활동</h2>
            <p class="mt-1 text-xs leading-5 text-muted">최근 시각이 확인되는 활동과 현재 감지된 개발 흔적을 구분해 보여줍니다. 현재 작업 중이거나 업무 우선순위라는 의미는 아닙니다.</p>
          </div>
          <span class="shrink-0 rounded-full border border-line bg-black/10 px-2.5 py-1 font-mono text-xs text-muted">최대 5개</span>
        </div>

        <div v-if="recentDevelopmentActivity.length" class="mt-4 grid auto-cols-[minmax(17rem,88%)] grid-flow-col gap-3 overflow-x-auto pb-2 [scroll-snap-type:x_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:auto-cols-auto lg:grid-flow-row lg:grid-cols-5 lg:overflow-visible lg:pb-0">
          <button v-for="signal in recentDevelopmentActivity" :key="signal.projectId" type="button"
            class="min-w-0 rounded-xl border border-line/80 bg-black/10 p-3.5 text-left transition [scroll-snap-align:start] hover:border-accent/30 hover:bg-accent/[0.025] focus:outline-none focus:ring-2 focus:ring-accent/40"
            :aria-label="`${signal.projectName} 프로젝트 상세 열기: ${activityLevelLabel(signal.level)}. ${signal.reasons.map(reason => reason.label).join(', ')}`"
            @click="openActivityProject(signal.projectId)">
            <span class="block min-w-0 break-words text-sm font-semibold leading-5 text-ink">{{ signal.projectName }}</span>
            <span class="mt-2 inline-flex rounded-md border px-2 py-1 text-[10px] font-medium" :class="activityLevelTone(signal.level)">{{ activityLevelLabel(signal.level) }}</span>
            <span class="mt-2 block break-words text-xs leading-5 text-muted">{{ signal.reasons.map(reason => reason.label).join(' · ') }}</span>
          </button>
        </div>
        <p v-else class="mt-4 rounded-xl border border-line/80 bg-black/10 px-3.5 py-3 text-xs text-muted">판단할 수 있는 개발 활동 신호가 없습니다.</p>
      </section>

      <section v-if="projects.discovery" class="mb-5 rounded-2xl border border-line bg-panel/90 p-4 shadow-panel sm:p-5" aria-labelledby="work-overview-heading">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">개인 작업 관제</p>
            <h2 id="work-overview-heading" class="mt-1 text-lg font-semibold text-ink">내 작업 한눈에</h2>
            <p class="mt-1 text-xs leading-5 text-muted">사용자 작업 문맥과 자동 감지 상태는 서로 다른 기준으로 표시됩니다.</p>
          </div>
          <dl class="flex flex-wrap gap-2 text-[11px] text-muted" aria-label="내 작업 개수 요약">
            <div class="rounded-full border border-line bg-black/10 px-2.5 py-1">현재 작업 <strong class="ml-1 font-mono text-ink">{{ workOverview.current.length }}</strong></div>
            <div class="rounded-full border border-line bg-black/10 px-2.5 py-1">다음 작업 <strong class="ml-1 font-mono text-ink">{{ workOverview.next.length }}</strong></div>
            <div class="rounded-full border border-line bg-black/10 px-2.5 py-1">막힌 프로젝트 <strong class="ml-1 font-mono text-amber-200">{{ workOverview.blocked.length }}</strong></div>
            <div class="rounded-full border border-line bg-black/10 px-2.5 py-1">확인 필요 <strong class="ml-1 font-mono text-amber-200">{{ workOverview.attention.length }}</strong></div>
            <div class="rounded-full border border-line bg-black/10 px-2.5 py-1">최근 완료 <strong class="ml-1 font-mono text-accent">{{ workOverview.completed.length }}</strong></div>
          </dl>
        </div>

        <div class="mt-4 grid auto-cols-[minmax(16rem,85%)] grid-flow-col gap-3 overflow-x-auto pb-2 [scroll-snap-type:x_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:auto-cols-auto lg:grid-flow-row lg:grid-cols-5 lg:overflow-visible lg:pb-0">
          <article class="h-64 min-w-0 rounded-xl border border-line/80 bg-black/10 p-3 [scroll-snap-align:start]">
            <div class="flex items-center justify-between gap-2 border-b border-line/70 pb-2">
              <h3 class="text-sm font-semibold text-ink">현재 작업</h3>
              <span class="text-[10px] text-slate-500">사용자 작성</span>
            </div>
            <ul v-if="workOverview.current.length" class="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
              <li v-for="item in workOverview.current" :key="item.projectId">
                <button type="button" class="w-full rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:border-line hover:bg-white/[0.025] focus:outline-none focus:ring-2 focus:ring-accent/40" @click="revealProject(item.projectId)">
                  <span class="flex items-center justify-between gap-2 text-xs font-medium text-ink">
                    <span class="truncate">{{ item.projectName }}</span>
                    <span class="shrink-0 text-[10px]" :class="item.runtimeStatus === 'running' ? 'text-accent' : 'text-slate-500'">{{ runtimeStatusLabel(item.runtimeStatus) }}</span>
                  </span>
                  <span class="mt-1 block max-h-10 overflow-hidden break-words text-xs leading-5 text-muted">{{ item.currentFocus }}</span>
                </button>
              </li>
            </ul>
            <p v-else class="mt-3 text-xs leading-5 text-muted">{{ workContextEmptyLabel('기록된 현재 작업이 없습니다.') }}</p>
          </article>

          <article class="h-64 min-w-0 rounded-xl border border-line/80 bg-black/10 p-3 [scroll-snap-align:start]">
            <div class="flex items-center justify-between gap-2 border-b border-line/70 pb-2">
              <h3 class="text-sm font-semibold text-ink">다음 작업</h3>
              <span class="text-[10px] text-slate-500">사용자 작성</span>
            </div>
            <ul v-if="workOverview.next.length" class="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
              <li v-for="item in workOverview.next" :key="item.projectId">
                <button type="button" class="w-full rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:border-line hover:bg-white/[0.025] focus:outline-none focus:ring-2 focus:ring-accent/40" @click="revealProject(item.projectId)">
                  <span class="block truncate text-xs font-medium text-ink">{{ item.projectName }}</span>
                  <span class="mt-1 block max-h-10 overflow-hidden break-words text-xs leading-5 text-muted">{{ item.action }}</span>
                  <span v-if="item.remaining" class="mt-1 block text-[10px] text-slate-500">외 {{ item.remaining }}개</span>
                </button>
              </li>
            </ul>
            <p v-else class="mt-3 text-xs leading-5 text-muted">{{ workContextEmptyLabel('등록된 다음 작업이 없습니다.') }}</p>
          </article>

          <article class="h-64 min-w-0 rounded-xl border border-amber-300/15 bg-amber-300/[0.025] p-3 [scroll-snap-align:start]">
            <div class="flex items-center justify-between gap-2 border-b border-line/70 pb-2">
              <h3 class="text-sm font-semibold text-ink">막힌 점</h3>
              <span class="text-[10px] text-amber-200">사용자 작성</span>
            </div>
            <ul v-if="workOverview.blocked.length" class="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
              <li v-for="item in workOverview.blocked" :key="item.projectId">
                <button type="button" class="w-full rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:border-amber-300/20 hover:bg-amber-300/[0.04] focus:outline-none focus:ring-2 focus:ring-amber-300/30" @click="revealProject(item.projectId)">
                  <span class="block truncate text-xs font-medium text-ink">{{ item.projectName }}</span>
                  <span class="mt-1 block max-h-10 overflow-hidden break-words text-xs leading-5 text-amber-100">{{ item.blocker }}</span>
                </button>
              </li>
            </ul>
            <p v-else class="mt-3 text-xs leading-5 text-muted">{{ workContextEmptyLabel('기록된 막힌 점이 없습니다.') }}</p>
          </article>

          <article class="h-64 min-w-0 rounded-xl border border-amber-300/15 bg-black/10 p-3 [scroll-snap-align:start]">
            <div class="flex items-center justify-between gap-2 border-b border-line/70 pb-2">
              <h3 class="text-sm font-semibold text-ink">확인 필요</h3>
              <span class="text-[10px] text-accent">자동 감지</span>
            </div>
            <ul v-if="workOverview.attention.length" class="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
              <li v-for="item in workOverview.attention" :key="item.projectId">
                <button type="button" class="w-full rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:border-amber-300/20 hover:bg-amber-300/[0.04] focus:outline-none focus:ring-2 focus:ring-amber-300/30" @click="revealProject(item.projectId)">
                  <span class="block truncate text-xs font-medium text-ink">{{ item.projectName }}</span>
                  <span class="mt-1 block max-h-10 overflow-hidden break-words text-xs leading-5 text-amber-100">{{ healthReason(item.health) }}</span>
                </button>
              </li>
            </ul>
            <p v-else class="mt-3 text-xs leading-5 text-muted">{{ projects.healthStatus === 'loading' ? '프로젝트 상태를 평가하는 중입니다.' : '자동 감지상 확인할 프로젝트가 없습니다.' }}</p>
          </article>

          <article class="h-64 min-w-0 rounded-xl border border-accent/15 bg-accent/[0.025] p-3 [scroll-snap-align:start]">
            <div class="flex items-center justify-between gap-2 border-b border-line/70 pb-2">
              <h3 class="text-sm font-semibold text-ink">최근 완료</h3>
              <span class="text-[10px] text-slate-500">최신 5개</span>
            </div>
            <ul v-if="workOverview.completed.length" class="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
              <li v-for="item in workOverview.completed" :key="`${item.projectId}:${item.actionId}`">
                <button type="button" class="w-full rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:border-accent/20 hover:bg-accent/[0.04] focus:outline-none focus:ring-2 focus:ring-accent/30" @click="revealProject(item.projectId)">
                  <span class="block truncate text-xs font-medium text-ink">{{ item.projectName }}</span>
                  <span class="mt-1 block truncate text-xs text-muted" :title="item.action">{{ item.action }}</span>
                  <time class="mt-1 block text-[10px] text-slate-500" :datetime="item.completedAt">{{ completedTimeLabel(item.completedAt) }}</time>
                </button>
              </li>
            </ul>
            <p v-else class="mt-3 text-xs leading-5 text-muted">{{ workContextEmptyLabel('최근 완료한 작업이 없습니다.') }}</p>
          </article>
        </div>
      </section>

      <div class="min-w-0">
        <section class="min-h-72 min-w-0 rounded-2xl border border-line bg-panel/90 p-6 shadow-panel" aria-labelledby="projects-heading">
          <div class="flex items-center justify-between gap-4">
            <div>
              <p class="font-mono text-xs uppercase tracking-[0.18em] text-muted">작업 공간</p>
              <h2 id="projects-heading" class="mt-2 text-lg font-medium text-ink">프로젝트</h2>
            </div>
            <span class="rounded-md border border-line bg-black/10 px-2.5 py-1 font-mono text-xs text-muted">
              {{ overview.total }}개 중 {{ visibleProjects.length }}개 표시
            </span>
          </div>

          <div v-if="projects.discovery" class="mt-5 flex items-start justify-between gap-4 border-b border-line pb-4">
            <div class="min-w-0">
              <p class="font-mono text-xs uppercase tracking-[0.14em] text-muted">검색 위치</p>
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
              새로고침
            </button>
          </div>

          <div
            v-if="projects.discovery?.warnings.length"
            class="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3.5 py-3 text-sm text-amber-100"
            role="status"
          >
            폴더 {{ projects.discovery.warnings.length }}개의 내용을 확인하지 못했습니다.
          </div>

          <div v-if="projects.discovery" class="mt-4 space-y-3 border-b border-line pb-4">
            <label class="block">
              <span class="sr-only">프로젝트 검색</span>
              <input
                v-model="searchQuery"
                class="h-10 w-full rounded-lg border border-line bg-black/15 px-3.5 text-sm text-ink outline-none transition placeholder:text-slate-600 hover:border-slate-600 focus:border-accent/60 focus:ring-2 focus:ring-accent/20"
                type="search"
                placeholder="이름, 경로, 브랜치 또는 원격 저장소 검색"
              >
            </label>
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex flex-wrap gap-2" aria-label="프로젝트 필터">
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
                정렬
                <select
                  v-model="sortBy"
                  class="h-9 rounded-lg border border-line bg-[#0d1218] px-2.5 text-xs text-ink outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20"
                >
                  <option value="health">확인 필요 우선</option>
                  <option value="recent">최근 커밋</option>
                  <option value="name">이름</option>
                </select>
              </label>
            </div>
          </div>

          <div v-if="projects.status === 'loading'" class="mt-6 space-y-3" aria-live="polite" aria-label="프로젝트 불러오는 중">
            <div v-for="item in 3" :key="item" class="h-16 animate-pulse rounded-xl border border-line bg-white/[0.025]" />
          </div>

          <div
            v-else-if="agent.status === 'disconnected' || projects.status === 'unavailable'"
            class="mt-6 grid min-h-40 place-items-center rounded-xl border border-dashed border-line bg-black/10 px-6 text-center"
          >
            <div>
              <p class="text-sm font-medium text-ink">프로젝트를 자동 감지할 수 없습니다.</p>
              <p class="mt-1 text-sm text-muted">작업 공간을 확인하려면 로컬 에이전트를 실행하세요.</p>
            </div>
          </div>

          <ul v-else-if="visibleProjects.length" class="mt-4 space-y-3" aria-label="자동 감지된 프로젝트">
            <li
              v-for="project in visibleProjects"
              :key="project.id"
              :id="`project-${project.id}`"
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
                    <button type="button" class="block max-w-full truncate text-left text-sm font-semibold text-ink hover:text-accent focus:outline-none focus:ring-2 focus:ring-accent/40"
                      :aria-label="`${project.name} 상세 보기`" @click="openProjectDetail(project)">{{ project.name }}</button>
                    <div v-if="categoryLabel(project) || project.identity?.stack.length" class="mt-1.5 flex min-w-0 flex-wrap items-center gap-2">
                      <span v-if="categoryLabel(project)" class="rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em]" :class="categoryTone(project)">
                        {{ categoryLabel(project) }}
                      </span>
                      <span v-if="project.identity?.stack.length" class="truncate text-xs text-slate-400" :title="project.identity.stack.join(' · ')">
                        {{ project.identity.stack.join(' · ') }}
                      </span>
                    </div>
                  </div>
                </div>

                <div class="flex flex-wrap justify-start gap-2 sm:shrink-0 sm:justify-end">
                  <span v-if="seenStates.status === 'ready' && seenChangesFor(project).length"
                    class="rounded-full border border-sky-300/25 bg-sky-300/[0.08] px-2.5 py-1 text-xs font-medium text-sky-200">
                    새 변화 {{ seenChangesFor(project).length }}
                  </span>
                  <span v-else-if="seenStates.status === 'ready' && !seenStateByRepositoryId.get(project.id)"
                    class="rounded-full border border-line bg-white/[0.025] px-2.5 py-1 text-xs text-muted">
                    첫 확인 전
                  </span>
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
                    {{ project.git.workingTree.clean ? '변경 없음' : `변경 ${changeCount(project)}개` }}
                  </span>
                </div>
              </div>

              <p class="mt-4 border-t border-line/80 pt-3 font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-slate-500">Project Pulse · 자동 감지</p>
              <section class="mt-2" :aria-label="`${project.name} 프로젝트 상태`">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="mr-auto font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">프로젝트 상태</p>
                  <span
                    class="rounded-md border px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]"
                    :class="healthTone(healthFor(project.id))"
                  >
                    {{ healthLabel(healthFor(project.id)) }}
                  </span>
                </div>
                <template v-if="healthFor(project.id)">
                  <p
                    class="mt-2 text-sm font-medium leading-5"
                    :class="healthFor(project.id)?.status === 'attention' ? 'text-amber-100' : 'text-ink'"
                  >
                    {{ healthReason(healthFor(project.id)!) }}
                  </p>
                  <ul v-if="(healthFor(project.id)?.issues.length ?? 0) > 1" class="mt-2 space-y-1">
                    <li
                      v-for="issue in healthFor(project.id)?.issues.slice(1, 3)"
                      :key="issue.code"
                      class="text-xs text-muted"
                    >
                      <span class="mr-1 font-mono uppercase text-slate-400">{{ severityLabel(issue.severity) }}</span>
                      {{ healthIssueTitle(issue.code) }}
                    </li>
                  </ul>
                  <p v-if="incompleteCoverage(healthFor(project.id)!)" class="mt-2 font-mono text-[11px] text-slate-500">
                    {{ incompleteCoverage(healthFor(project.id)!) }}
                  </p>
                </template>
                <p v-else class="mt-2 text-xs text-muted">
                  {{ projects.healthStatus === 'loading' ? '로컬과 GitHub 상태를 함께 평가하는 중입니다...' : '프로젝트 상태를 평가할 수 없습니다.' }}
                </p>
              </section>

              <section class="mt-4 border-t border-line/80 pt-3" :aria-label="`${project.name} 작업 문맥`">
                <div class="flex items-center justify-between gap-3">
                  <p class="font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-slate-500">작업 문맥</p>
                  <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/40"
                    :aria-label="`${project.name} 작업 문맥 편집`" @click="openWorkContext(project.id)">편집</button>
                </div>
                <template v-if="hasWorkContext(workContextFor(project.id))">
                  <div v-if="workContextFor(project.id)?.currentFocus" class="mt-2">
                    <p class="font-mono text-[10px] text-slate-500">현재 작업</p>
                    <p class="mt-1 max-h-10 overflow-hidden break-words text-sm leading-5 text-ink">{{ workContextFor(project.id)?.currentFocus }}</p>
                  </div>
                  <div v-if="pendingActions(workContextFor(project.id)).length" class="mt-3">
                    <p class="font-mono text-[10px] text-slate-500">다음 작업</p>
                    <ul class="mt-1 space-y-1">
                      <li v-for="action in pendingActions(workContextFor(project.id)).slice(0, 2)" :key="action.id" class="flex min-w-0 gap-2 text-xs text-muted">
                        <span aria-hidden="true">○</span><span class="truncate" :title="action.text">{{ action.text }}</span>
                      </li>
                    </ul>
                    <p class="mt-1 text-xs text-slate-500">
                      다음 작업 {{ pendingActions(workContextFor(project.id)).length }}개 · 최근 완료 {{ completedActions(workContextFor(project.id)).length }}개
                    </p>
                  </div>
                  <p v-if="workContextFor(project.id)?.blocker" class="mt-3 break-words rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-xs text-amber-200">
                    <span class="font-medium">막힌 점:</span> {{ workContextFor(project.id)?.blocker }}
                  </p>
                  <time class="mt-2 block text-[11px] text-slate-500" :datetime="workContextFor(project.id)?.updatedAt">
                    {{ relativeCommitTime(workContextFor(project.id)!.updatedAt) }} 업데이트
                  </time>
                </template>
                <div v-else class="mt-2 text-xs text-muted">
                  <template v-if="workContexts.status === 'loading' || workContexts.status === 'idle'">작업 문맥을 불러오는 중입니다...</template>
                  <template v-else-if="workContexts.status === 'unavailable'">작업 문맥을 불러올 수 없습니다. 자동 감지 상태에는 영향이 없습니다.</template>
                  <template v-else>
                    <p class="text-ink">아직 작업 문맥이 없습니다.</p>
                    <p class="mt-1 leading-5">현재 작업을 기록해 두면 다음에 바로 이어서 작업할 수 있습니다.</p>
                  </template>
                </div>
              </section>

              <section v-if="project.git.available && project.git.head" class="mt-4 border-t border-line/80 pt-3" :aria-label="`${project.name} 최근 Git 활동`">
                <p class="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">최근 Git 활동</p>
                <div class="mt-2 flex min-w-0 items-baseline gap-2">
                  <time class="shrink-0 text-xs text-muted" :datetime="project.git.head.committedAt">{{ relativeCommitTime(project.git.head.committedAt) }}</time>
                  <span class="truncate text-sm text-ink" :title="project.git.head.subject">{{ project.git.head.subject }}</span>
                </div>
              </section>

              <section v-if="project.git.available && project.git.workingTree && !project.git.workingTree.clean" class="mt-4 border-t border-line/80 pt-3" :aria-label="`${project.name} 변경 사항`">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p class="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-amber-200">변경 사항 {{ changeCount(project) }}개</p>
                    <p class="mt-1 text-xs text-muted">{{ changeSummary(project) }}</p>
                  </div>
                  <button
                    v-if="changedFiles(project).length"
                    type="button"
                    class="min-h-9 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 text-xs font-medium text-amber-100 hover:bg-amber-300/[0.1] focus:outline-none focus:ring-2 focus:ring-amber-300/30"
                    :aria-label="`${project.name} 변경 파일 ${changedFiles(project).length}개 보기`"
                    @click="openChanges(project)"
                  >
                    파일 보기
                  </button>
                </div>
              </section>

              <p class="mt-4 border-t border-line/80 pt-3 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">자동 감지 상세</p>
              <p class="mt-3 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">로컬 상태</p>
              <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/80 pt-3">
                <span v-if="project.runtime.status === 'running'" class="font-mono text-xs text-muted">
                  {{ processLabel(project) }}
                </span>
                <span v-else-if="project.runtime.status === 'unknown'" class="text-xs text-amber-200">
                  {{ project.runtime.error === 'timeout' ? '실행 상태 확인 시간이 초과되었습니다.' : '실행 상태를 확인할 수 없습니다.' }}
                </span>
                <span v-else class="text-xs text-muted">일치하는 로컬 프로세스가 없습니다.</span>

                <div v-if="project.runtime.ports.length" class="flex flex-wrap items-center gap-2">
                  <template v-for="port in project.runtime.ports.slice(0, 3)" :key="`${port.pid}:${port.address}:${port.port}`">
                    <a
                      v-if="portUrl(project, port.port)"
                      class="rounded-md border border-accent/20 bg-accent/[0.07] px-2 py-1 font-mono text-xs text-accent transition hover:bg-accent/[0.12] focus:outline-none focus:ring-2 focus:ring-accent/40"
                      :href="portUrl(project, port.port) ?? undefined"
                      target="_blank"
                      rel="noreferrer"
                      :title="`${portUrl(project, port.port)} 열기`"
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

              <div v-if="project.git.available" class="mt-3 border-t border-line/60 pt-3">
                <div>
                  <p class="font-mono text-xs uppercase tracking-[0.12em] text-muted">브랜치</p>
                  <p class="mt-1 truncate font-mono text-sm text-ink">{{ branchLabel(project) }}</p>
                  <p class="mt-1 text-xs text-muted">{{ changeSummary(project) }}</p>
                </div>
              </div>

              <div v-if="project.git.available" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line/60 pt-3 text-xs text-muted">
                <span
                  v-if="project.git.upstream"
                  class="font-mono"
                  title="로컬 Git tracking ref 기준이며 fetch는 수행하지 않습니다."
                >
                  로컬 tracking · {{ project.git.upstream.name }}
                  <span class="ml-1 text-ink">↑{{ project.git.upstream.ahead }} ↓{{ project.git.upstream.behind }}</span>
                </span>
                <span v-else>upstream 없음</span>
                <span v-if="project.git.originUrl" class="min-w-0 truncate font-mono" :title="project.git.originUrl">
                  origin · {{ project.git.originUrl }}
                </span>
                <span v-else>origin 없음</span>
              </div>

              <div v-else class="mt-4 border-t border-line/80 pt-3">
                <p class="text-sm text-rose-300">Git 상태를 확인할 수 없습니다.</p>
                <p class="mt-1 text-xs text-muted">
                  {{ project.git.error === 'timeout' ? '확인 시간이 초과되었습니다.' : '저장소를 확인하지 못했습니다.' }}
                </p>
              </div>

              <section class="mt-3 border-t border-line/60 pt-3" :aria-label="`${project.name} GitHub 상태`">
                <div class="flex items-center justify-between gap-3">
                  <p class="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">GitHub</p>
                  <span v-if="projects.githubStatus === 'loading'" class="animate-pulse text-xs text-muted">확인 중...</span>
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
                      열린 PR <strong class="font-mono font-medium text-ink">{{ githubFor(project.id)?.pullRequests?.openCount ?? 0 }}</strong>개
                    </span>
                    <span v-if="githubFor(project.id)?.pullRequests?.reviewRequestedCount" class="text-xs text-amber-200">
                      검토 필요 <strong class="font-mono font-medium">{{ githubFor(project.id)?.pullRequests?.reviewRequestedCount }}</strong>개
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
                      {{ githubFor(project.id)?.repository?.defaultBranch }} · {{ relativeCommitTime(githubFor(project.id)!.remote!.updatedAt) }} 업데이트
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
                  {{ githubUnavailableMessageKo(githubFor(project.id)!.status) }}
                </p>
                <p v-else-if="projects.githubStatus === 'unavailable'" class="mt-2 text-xs text-muted">
                  GitHub 정보를 확인할 수 없습니다. 로컬 상태에는 영향이 없습니다.
                </p>
              </section>

              <p class="mt-3 truncate border-t border-line/60 pt-3 font-mono text-xs text-muted" :title="project.path">
                {{ project.path }}
              </p>
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" class="min-h-10 rounded-lg border border-accent/25 bg-accent/[0.07] px-3 text-xs font-medium text-accent hover:bg-accent/[0.12] focus:outline-none focus:ring-2 focus:ring-accent/40"
                  :aria-label="`${project.name} 프로젝트 상세 보기`" @click="openProjectDetail(project)">
                  상세 보기
                </button>
                <button type="button" class="min-h-10 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
                  :disabled="!canHandoff" :aria-label="`${project.name} Codex 작업 이어가기`" @click="openHandoff(project.id)">
                  Codex 작업 이어가기
                </button>
                <span class="text-xs text-muted">{{ canHandoff ? '미리보고 복사' : '현재 상태를 준비하는 중...' }}</span>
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
              <p class="mt-4 text-sm font-medium text-ink">{{ hasActiveView ? '조건에 맞는 프로젝트가 없습니다.' : '아직 감지된 프로젝트가 없습니다.' }}</p>
              <p class="mt-1 text-sm text-muted">
                {{ hasActiveView ? '다른 검색어를 입력하거나 필터를 초기화해 보세요.' : '검색 위치에서 Git 저장소를 찾지 못했습니다.' }}
              </p>
              <button
                v-if="hasActiveView"
                class="mt-4 min-h-10 rounded-lg border border-line px-3.5 text-sm font-medium text-ink transition hover:border-slate-500 hover:bg-white/[0.04] active:translate-y-px focus:outline-none focus:ring-2 focus:ring-accent/30"
                type="button"
                @click="clearView"
              >
                필터 초기화
              </button>
            </div>
          </div>

          <p v-if="projects.discovery" class="mt-4 text-right font-mono text-[11px] text-slate-600">
            자동 감지 {{ formatDuration(projects.discovery.durationMs) }} · Git {{ formatDuration(projects.discovery.gitDurationMs) }} · 실행 상태 {{ formatDuration(projects.discovery.runtimeDurationMs) }}<template v-if="projects.githubOverview"> · GitHub {{ formatDuration(projects.githubOverview.durationMs) }}{{ projects.githubOverview.cached ? ' · 캐시 사용' : '' }}</template>
          </p>
        </section>
      </div>
    </main>
    <dialog ref="detailDialog" aria-labelledby="project-detail-title" aria-describedby="project-detail-description"
      class="m-auto max-h-[94dvh] w-[calc(100%_-_1rem)] max-w-6xl overflow-y-auto rounded-xl border border-line bg-[#0d1218] p-4 text-ink shadow-panel backdrop:bg-black/75 sm:w-[calc(100%_-_2rem)] sm:p-6"
      @cancel.prevent="closeProjectDetail">
      <template v-if="detailProject">
        <header class="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div class="min-w-0">
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">Project Detail Workspace</p>
            <h2 id="project-detail-title" class="mt-1 break-words text-xl font-semibold sm:text-2xl">{{ detailProject.name }}</h2>
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <span v-if="categoryLabel(detailProject)" class="rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em]" :class="categoryTone(detailProject)">{{ categoryLabel(detailProject) }}</span>
              <span v-if="detailProject.identity?.stack.length" class="text-xs text-slate-400">{{ detailProject.identity.stack.join(' · ') }}</span>
            </div>
            <p id="project-detail-description" class="mt-2 break-all font-mono text-[11px] text-muted">{{ detailProject.path }}</p>
          </div>
          <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent" @click="closeProjectDetail">닫기</button>
        </header>

        <section class="mt-4 rounded-xl border border-accent/20 bg-accent/[0.035] p-3.5" :aria-label="`${detailProject.name} 빠른 실행`">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold text-ink">빠른 실행</h3>
              <p class="mt-1 text-[11px] text-muted">현재 프로젝트의 확인된 위치와 연결 정보만 사용합니다.</p>
            </div>
            <span class="font-mono text-[10px] uppercase text-slate-500">Open · move · copy</span>
          </div>
          <div class="mt-3 flex flex-wrap gap-2">
            <button type="button" class="min-h-9 rounded-lg border border-accent/25 bg-accent/[0.07] px-3 text-xs font-medium text-accent hover:bg-accent/[0.12] focus:ring-2 focus:ring-accent/40 disabled:cursor-wait disabled:opacity-50"
              :disabled="Boolean(quickActions.activeAction.value)" @click="runQuickAction('vscode')">{{ quickActions.activeAction.value === 'vscode' ? '여는 중...' : 'VS Code에서 열기' }}</button>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:ring-2 focus:ring-accent/40 disabled:cursor-wait disabled:opacity-50"
              :disabled="Boolean(quickActions.activeAction.value)" @click="runQuickAction('folder')">{{ quickActions.activeAction.value === 'folder' ? '여는 중...' : '폴더 열기' }}</button>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:ring-2 focus:ring-accent/40 disabled:cursor-wait disabled:opacity-50"
              :disabled="Boolean(quickActions.activeAction.value)" @click="runQuickAction('terminal')">{{ quickActions.activeAction.value === 'terminal' ? '여는 중...' : '터미널 열기' }}</button>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:ring-2 focus:ring-accent/40 disabled:opacity-40"
              :disabled="Boolean(quickActions.activeAction.value) || !detailProject.runtime.primaryUrl" :title="detailProject.runtime.primaryUrl ? '감지된 localhost 앱 열기' : '실행 중인 앱 주소가 없습니다.'" @click="runQuickAction('runtime-url')">{{ quickActions.activeAction.value === 'runtime-url' ? '여는 중...' : '실행 중인 앱 열기' }}</button>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:ring-2 focus:ring-accent/40 disabled:opacity-40"
              :disabled="Boolean(quickActions.activeAction.value) || githubFor(detailProject.id)?.status !== 'available' || !githubFor(detailProject.id)?.repository?.url" :title="githubFor(detailProject.id)?.status === 'available' ? '확인된 GitHub 저장소 열기' : '연결된 GitHub 저장소가 없습니다.'" @click="runQuickAction('github')">{{ quickActions.activeAction.value === 'github' ? '여는 중...' : 'GitHub 열기' }}</button>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:ring-2 focus:ring-accent/40 disabled:cursor-wait disabled:opacity-50"
              :disabled="Boolean(quickActions.activeAction.value)" @click="copyDetailPath">{{ quickActions.activeAction.value === 'copy-path' ? '복사 중...' : quickActions.feedback.value?.tone === 'success' && quickActions.feedback.value.message === '프로젝트 경로를 복사했습니다.' ? '복사됨' : '경로 복사' }}</button>
            <button type="button" class="min-h-9 rounded-lg border border-accent/25 bg-accent/[0.07] px-3 text-xs font-medium text-accent hover:bg-accent/[0.12] focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
              :disabled="!canHandoff || Boolean(quickActions.activeAction.value)" @click="openHandoff(detailProject.id)">Codex 작업 이어가기</button>
          </div>
          <p v-if="quickActions.feedback.value" class="mt-2 text-xs" :class="quickActions.feedback.value.tone === 'success' ? 'text-accent' : 'text-rose-300'" role="status" aria-live="polite">
            {{ quickActions.feedback.value.message }}
          </p>
        </section>

        <section class="mt-4 rounded-xl border border-line bg-black/10 p-4" :aria-label="`${detailProject.name} Project Pulse`">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold text-ink">Project Pulse</h3>
              <p class="mt-1 text-xs text-muted">지금 감지된 핵심 상태입니다. 시각이 없는 snapshot은 최근 활동으로 추정하지 않습니다.</p>
            </div>
            <span class="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">Current snapshot</span>
          </div>
          <dl class="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <div v-for="item in detailPulse" :key="item.kind" class="min-w-0 rounded-lg border p-3" :class="pulseTone(item)">
              <dt class="font-mono text-[10px] uppercase tracking-[0.12em] opacity-70">{{ item.label }}</dt>
              <dd class="mt-1 break-words text-sm font-semibold">{{ pulseValue(item) }}</dd>
            </div>
          </dl>
        </section>

        <section class="mt-4 rounded-xl border border-sky-300/20 bg-sky-300/[0.04] p-4" :aria-label="`${detailProject.name} 마지막 확인 이후`">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="text-sm font-semibold text-ink">마지막 확인 이후</h3>
            <time v-if="detailSeenSession?.baseline" class="font-mono text-[11px] text-slate-400" :datetime="detailSeenSession.baseline.seenAt">
              마지막 확인 {{ seenAtLabel(detailSeenSession.baseline.seenAt) }}
            </time>
          </div>
          <ul v-if="detailSeenSession?.baseline && detailSeenSession.changes.length" class="mt-3 grid gap-2 sm:grid-cols-2">
            <li v-for="change in detailSeenSession.changes" :key="change.kind" class="rounded-lg border border-sky-300/15 bg-black/10 px-3 py-2 text-xs text-sky-100">
              {{ change.label }}
            </li>
          </ul>
          <p v-else-if="detailSeenSession?.baseline" class="mt-2 text-xs text-muted">마지막 확인 이후 감지된 변화가 없습니다.</p>
          <p v-else-if="seenStates.status === 'ready'" class="mt-2 text-xs leading-5 text-muted">아직 비교 기준이 없습니다. 이 프로젝트를 확인하고 닫으면 다음부터 변경 사항을 비교합니다.</p>
          <p v-else class="mt-2 text-xs leading-5 text-muted">마지막 확인 기준을 불러올 수 없습니다. 다른 프로젝트 상태는 계속 확인할 수 있습니다.</p>
          <p class="mt-2 text-[11px] text-slate-500">이 화면에 표시된 비교 결과는 닫을 때까지 유지되며, 닫은 뒤 현재 상태가 새 기준으로 저장됩니다.</p>
        </section>

        <section class="mt-4 rounded-xl border border-line bg-black/10 p-4" :aria-label="`${detailProject.name} 최근 활동`">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 class="text-sm font-semibold text-ink">최근 활동</h3>
              <p class="mt-1 text-xs text-muted">실제 시각이 있는 commit, GitHub 상태, 검토 요청 PR 업데이트, Seen만 시간순으로 표시합니다.</p>
            </div>
            <span class="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">최신순 · 최대 10개</span>
          </div>
          <ol v-if="detailActivity.length" class="mt-3 divide-y divide-line/70 rounded-lg border border-line/80">
            <li v-for="event in detailActivity" :key="event.id" class="grid min-w-0 gap-2 px-3 py-3 sm:grid-cols-[6.25rem_5.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
              <time class="text-xs text-muted" :datetime="event.occurredAt" :title="seenAtLabel(event.occurredAt)">{{ relativeCommitTime(event.occurredAt) }}</time>
              <span class="w-fit rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium uppercase" :class="activityCategoryTone(event.category)">{{ activityCategoryLabel(event.category) }}</span>
              <div class="min-w-0">
                <p class="break-words text-sm text-ink">{{ event.title }}</p>
                <p v-if="event.detail" class="mt-0.5 truncate font-mono text-[11px] text-slate-400" :title="event.detail">{{ event.detail }}</p>
              </div>
              <button v-if="event.category === 'git_commit' && event.commitSha" type="button" class="min-h-8 justify-self-start rounded-md border border-rose-300/20 bg-rose-300/[0.04] px-2.5 text-[11px] text-rose-200 hover:bg-rose-300/[0.08] focus:ring-2 focus:ring-rose-300/30 sm:justify-self-end"
                :aria-label="`${event.detail} ${event.title} 변경 되돌리기 Preview`" @click="openRevertPreview(detailProject.id, event.commitSha)">이 커밋 변경 되돌리기</button>
            </li>
          </ol>
          <p v-else-if="recentCommits.status.value === 'loading'" class="mt-3 animate-pulse rounded-lg border border-dashed border-line p-4 text-xs text-muted">commit metadata와 최근 활동을 불러오는 중입니다...</p>
          <p v-else class="mt-3 rounded-lg border border-dashed border-line p-4 text-xs text-muted">신뢰할 수 있는 시각이 있는 최근 활동이 없습니다.</p>
        </section>

        <div class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)]">
          <div class="space-y-4">
            <section class="rounded-xl border border-line bg-black/10 p-4" :aria-label="`${detailProject.name} Git 현재 상태`">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 class="text-sm font-semibold">Git 현재 상태</h3>
                  <p class="mt-1 text-xs" :class="detailProject.git.upstream?.ahead && !detailProject.git.upstream.behind ? 'text-accent' : 'text-muted'">{{ pushStatusLabel(detailProject) }}</p>
                </div>
                <button v-if="canOpenPush(detailProject)" type="button" class="min-h-9 rounded-lg border border-accent/30 bg-accent/[0.07] px-3 text-xs font-medium text-accent hover:bg-accent/[0.12] focus:ring-2 focus:ring-accent/40"
                  @click="openPushPreview(detailProject.id)">GitHub에 반영</button>
              </div>
              <div v-if="detailProject.git.available" class="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                <div><p class="text-muted">Branch</p><p class="mt-1 break-all font-mono text-ink">{{ branchLabel(detailProject) }}</p></div>
                <div><p class="text-muted">HEAD</p><p class="mt-1 break-all font-mono text-ink">{{ detailProject.git.head ? `${detailProject.git.head.shortSha} · ${detailProject.git.head.subject}` : '아직 commit이 없습니다.' }}</p></div>
                <div><p class="text-muted">Upstream</p><p class="mt-1 break-all font-mono text-ink">{{ detailProject.git.upstream?.name ?? 'upstream 없음' }}</p></div>
                <div><p class="text-muted">Local tracking</p><p class="mt-1 font-mono text-ink">{{ detailProject.git.upstream ? `ahead ${detailProject.git.upstream.ahead} · behind ${detailProject.git.upstream.behind}` : '비교할 tracking branch 없음' }}</p></div>
                <div class="sm:col-span-2"><p class="text-muted">Working tree</p><p class="mt-1 text-ink">{{ changeSummary(detailProject) }}<template v-if="detailProject.git.workingTree && !detailProject.git.workingTree.clean"> · 파일 {{ changeCount(detailProject) }}개</template></p></div>
              </div>
              <div v-else class="mt-3 rounded-lg border border-dashed border-line p-4 text-xs text-muted">
                {{ detailProject.git.error === 'timeout' ? 'Git 확인 시간이 초과되었습니다. 다른 상세 정보는 계속 볼 수 있습니다.' : 'Git 저장소 상태를 확인할 수 없습니다.' }}
              </div>
            </section>

            <section class="rounded-xl border border-line bg-black/10 p-4" :aria-label="`${detailProject.name} 변경 파일`">
              <div class="flex items-center justify-between gap-3">
                <h3 class="text-sm font-semibold">변경 파일</h3>
                <span v-if="detailProject.git.workingTree && !detailProject.git.workingTree.clean" class="font-mono text-xs text-amber-200">{{ changeCount(detailProject) }}개</span>
              </div>
              <ul v-if="changedFiles(detailProject).length" class="mt-3 max-h-72 divide-y divide-line/70 overflow-y-auto rounded-lg border border-line/80">
                <li v-for="file in changedFiles(detailProject)" :key="`${file.path}:${file.statuses.join(',')}`" class="px-3 py-2.5 sm:flex sm:items-start sm:gap-3">
                  <div class="flex shrink-0 flex-wrap gap-1.5 sm:w-36">
                    <span v-for="status in file.statuses" :key="status" class="rounded-md border px-2 py-0.5 text-[10px] font-medium" :class="fileStatusTone(status)">{{ fileStatusLabel(status) }}</span>
                  </div>
                  <p class="mt-2 min-w-0 break-all font-mono text-xs leading-5 text-ink sm:mt-0">{{ file.path }}</p>
                </li>
              </ul>
              <p v-else-if="detailProject.git.workingTree?.clean" class="mt-3 rounded-lg border border-dashed border-accent/20 bg-accent/[0.04] p-4 text-xs text-accent">Working tree가 clean합니다.</p>
              <p v-else class="mt-3 rounded-lg border border-dashed border-line p-4 text-xs text-muted">변경 파일 목록을 확인할 수 없습니다.</p>
              <p class="mt-2 text-[11px] text-slate-500">파일 상태와 repository-relative 경로만 표시하며 source와 diff는 읽거나 표시하지 않습니다.</p>
            </section>

          </div>

          <div class="space-y-4">
            <section class="rounded-xl border border-line bg-black/10 p-4" :aria-label="`${detailProject.name} GitHub 상세 상태`">
              <h3 class="text-sm font-semibold">GitHub 상태</h3>
              <template v-if="githubFor(detailProject.id)?.status === 'available'">
                <a class="mt-3 block break-all font-mono text-xs text-accent underline decoration-line underline-offset-4" :href="githubFor(detailProject.id)?.repository?.url" target="_blank" rel="noreferrer">{{ githubFor(detailProject.id)?.repository?.owner }}/{{ githubFor(detailProject.id)?.repository?.name }}</a>
                <dl class="mt-3 grid grid-cols-2 gap-3 text-xs">
                  <div><dt class="text-muted">Default branch</dt><dd class="mt-1 font-mono text-ink">{{ githubFor(detailProject.id)?.repository?.defaultBranch }}</dd></div>
                  <div><dt class="text-muted">Remote 조회</dt><dd class="mt-1 text-ink">{{ githubFor(detailProject.id)?.fetchedAt ? relativeCommitTime(githubFor(detailProject.id)!.fetchedAt!) : '시각 없음' }}</dd></div>
                  <div><dt class="text-muted">Open PR</dt><dd class="mt-1 font-mono text-ink">{{ githubFor(detailProject.id)?.pullRequests?.openCount ?? 0 }}</dd></div>
                  <div><dt class="text-muted">Review requested</dt><dd class="mt-1 font-mono text-ink">{{ githubFor(detailProject.id)?.pullRequests?.reviewRequestedCount ?? 0 }}</dd></div>
                  <div class="col-span-2"><dt class="text-muted">CI</dt><dd class="mt-1 text-ink">{{ ciLabel(githubFor(detailProject.id)!) }}</dd></div>
                </dl>
              </template>
              <p v-else-if="projects.githubStatus === 'loading'" class="mt-3 animate-pulse text-xs text-muted">GitHub 정보를 확인하는 중입니다...</p>
              <p v-else class="mt-3 rounded-lg border border-dashed border-line p-4 text-xs text-muted">{{ githubFor(detailProject.id) ? githubUnavailableMessageKo(githubFor(detailProject.id)!.status) : 'GitHub 정보를 확인할 수 없습니다.' }}</p>
            </section>

            <section class="rounded-xl border border-line bg-black/10 p-4" :aria-label="`${detailProject.name} 상세 작업 문맥`">
              <div class="flex items-center justify-between gap-3">
                <h3 class="text-sm font-semibold">Work Context</h3>
                <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink hover:border-accent/50 focus:ring-2 focus:ring-accent/40" @click="openWorkContext(detailProject.id)">작업 문맥 편집</button>
              </div>
              <template v-if="hasWorkContext(workContextFor(detailProject.id))">
                <div v-if="workContextFor(detailProject.id)?.currentFocus" class="mt-3"><p class="font-mono text-[10px] uppercase text-slate-500">현재 작업</p><p class="mt-1 break-words text-sm leading-5">{{ workContextFor(detailProject.id)?.currentFocus }}</p></div>
                <div class="mt-3"><p class="font-mono text-[10px] uppercase text-slate-500">다음 작업</p><ul v-if="pendingActions(workContextFor(detailProject.id)).length" class="mt-1 space-y-1.5"><li v-for="action in pendingActions(workContextFor(detailProject.id)).slice(0, 5)" :key="action.id" class="flex gap-2 text-xs text-muted"><span aria-hidden="true">○</span><span class="break-words">{{ action.text }}</span></li></ul><p v-else class="mt-1 text-xs text-muted">등록된 다음 작업이 없습니다.</p></div>
                <div class="mt-3"><p class="font-mono text-[10px] uppercase text-slate-500">최근 완료</p><ul v-if="completedActions(workContextFor(detailProject.id)).length" class="mt-1 space-y-1.5"><li v-for="action in completedActions(workContextFor(detailProject.id)).slice(0, 5)" :key="action.id" class="text-xs text-muted">✓ {{ action.text }}</li></ul><p v-else class="mt-1 text-xs text-muted">최근 완료한 작업이 없습니다.</p></div>
                <div v-if="workContextFor(detailProject.id)?.blocker" class="mt-3 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] p-3 text-xs text-amber-100"><p class="font-medium">막힌 점</p><p class="mt-1 break-words">{{ workContextFor(detailProject.id)?.blocker }}</p></div>
                <div v-if="workContextFor(detailProject.id)?.notes" class="mt-3"><p class="font-mono text-[10px] uppercase text-slate-500">메모</p><p class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-muted">{{ workContextFor(detailProject.id)?.notes }}</p></div>
              </template>
              <p v-else class="mt-3 rounded-lg border border-dashed border-line p-4 text-xs text-muted">{{ workContextEmptyLabel('아직 작업 문맥이 없습니다.') }}</p>
            </section>

          </div>
        </div>
      </template>
    </dialog>
    <dialog ref="revertDialog" aria-labelledby="revert-preview-title" aria-describedby="revert-preview-description"
      class="m-auto max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-2xl overflow-y-auto rounded-xl border border-rose-300/20 bg-[#0d1218] p-4 text-ink shadow-panel backdrop:bg-black/80 sm:w-[calc(100%_-_2rem)] sm:p-6"
      @cancel.prevent="closeRevertPreview">
      <header class="flex items-start justify-between gap-3 border-b border-line pb-4">
        <div class="min-w-0">
          <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-rose-200">Safe Git revert</p>
          <h2 id="revert-preview-title" class="mt-1 text-lg font-semibold">새 revert commit 생성</h2>
        </div>
        <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent disabled:opacity-50" :disabled="safeRevert.executeStatus.value === 'running'" @click="closeRevertPreview">취소</button>
      </header>
      <p id="revert-preview-description" class="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] p-3 text-sm leading-6 text-amber-100">
        기존 커밋을 삭제하지 않습니다.<br>선택한 커밋의 변경을 되돌리는 새 커밋을 생성합니다.
      </p>

      <div v-if="safeRevert.previewStatus.value === 'loading'" class="my-8 text-center text-sm text-muted" role="status">현재 repository 상태를 새로 확인하는 중입니다...</div>
      <div v-else-if="safeRevert.preview.value" class="mt-4">
        <dl class="grid gap-3 rounded-xl border border-line bg-black/10 p-4 text-xs sm:grid-cols-2">
          <div><dt class="text-muted">프로젝트</dt><dd class="mt-1 font-medium text-ink">{{ safeRevert.preview.value.projectName }}</dd></div>
          <div><dt class="text-muted">현재 branch</dt><dd class="mt-1 font-mono text-ink">{{ safeRevert.preview.value.branch || '확인 불가' }}</dd></div>
          <div><dt class="text-muted">현재 HEAD</dt><dd class="mt-1 font-mono text-ink">{{ safeRevert.preview.value.currentHeadShortSha }}</dd></div>
          <div><dt class="text-muted">되돌릴 commit</dt><dd class="mt-1 font-mono text-rose-200">{{ safeRevert.preview.value.targetCommitShortSha }}</dd></div>
          <div class="sm:col-span-2"><dt class="text-muted">Commit title</dt><dd class="mt-1 break-words text-ink">{{ safeRevert.preview.value.targetCommitSubject }}</dd></div>
          <div><dt class="text-muted">Commit 시각</dt><dd class="mt-1 text-ink">{{ new Date(safeRevert.preview.value.targetCommitCommittedAt).toLocaleString('ko-KR') }}</dd></div>
          <div><dt class="text-muted">Working tree</dt><dd class="mt-1" :class="safeRevert.preview.value.workingTreeClean ? 'text-accent' : 'text-rose-200'">{{ safeRevert.preview.value.workingTreeClean ? 'Clean' : '변경 있음' }}</dd></div>
          <div><dt class="text-muted">Upstream</dt><dd class="mt-1 font-mono text-ink">{{ safeRevert.preview.value.upstream ? `ahead ${safeRevert.preview.value.upstream.ahead} · behind ${safeRevert.preview.value.upstream.behind}` : '연결 없음' }}</dd></div>
          <div><dt class="text-muted">Git conflict</dt><dd class="mt-1 font-mono" :class="safeRevert.preview.value.conflicted ? 'text-rose-200' : 'text-accent'">{{ safeRevert.preview.value.conflicted }}개</dd></div>
        </dl>

        <p v-if="safeRevert.preview.value.blocker" class="mt-3 rounded-lg border border-rose-300/25 bg-rose-300/[0.07] p-3 text-sm text-rose-100" role="alert">
          실행 차단 · {{ revertBlockerLabel(safeRevert.preview.value.blocker) }}
        </p>
        <div v-else-if="safeRevert.executeStatus.value !== 'succeeded'" class="mt-4 rounded-lg border border-line p-3">
          <p class="text-xs leading-5 text-muted">실행 직전에 HEAD와 working tree를 다시 검사합니다. 충돌 시 자동 해결하지 않고 DevRadar가 시작한 revert만 중단하여 원래 상태 복구를 확인합니다.</p>
        </div>

        <div v-if="safeRevert.result.value" class="mt-4 rounded-xl border border-accent/25 bg-accent/[0.06] p-4" role="status">
          <p class="font-semibold text-accent">되돌리기 완료</p>
          <p class="mt-2 font-mono text-xs text-ink">{{ safeRevert.result.value.newHeadShortSha }} · {{ safeRevert.result.value.newCommitSubject }}</p>
          <p class="mt-2 text-xs leading-5 text-muted">로컬에 revert commit이 생성되었습니다. GitHub에는 아직 push되지 않았습니다.</p>
          <button type="button" class="mt-3 min-h-9 rounded-lg border border-accent/30 bg-accent/[0.08] px-3 text-xs font-medium text-accent hover:bg-accent/[0.13] focus:ring-2 focus:ring-accent/40" @click="openPushAfterRevert">GitHub에 반영</button>
        </div>
      </div>
      <p v-if="safeRevert.errorMessage.value" class="mt-4 rounded-lg border border-rose-300/25 bg-rose-300/[0.07] p-3 text-sm text-rose-100" role="alert">{{ safeRevert.errorMessage.value }}</p>

      <footer class="mt-5 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <button type="button" class="min-h-10 rounded-lg border border-line px-4 text-sm text-ink focus:ring-2 focus:ring-accent disabled:opacity-50" :disabled="safeRevert.executeStatus.value === 'running'" @click="closeRevertPreview">{{ safeRevert.executeStatus.value === 'succeeded' ? '닫기' : '취소' }}</button>
        <button v-if="safeRevert.executeStatus.value !== 'succeeded'" type="button" class="min-h-10 rounded-lg border border-rose-300/35 bg-rose-300/[0.09] px-4 text-sm font-medium text-rose-100 hover:bg-rose-300/[0.14] focus:ring-2 focus:ring-rose-300/40 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!safeRevert.preview.value?.canRevert || safeRevert.executeStatus.value === 'running'" @click="executeRevert">{{ safeRevert.executeStatus.value === 'running' ? '생성 중...' : '새 revert commit 생성' }}</button>
      </footer>
    </dialog>
    <dialog ref="pushDialog" aria-labelledby="push-preview-title" aria-describedby="push-preview-description"
      class="m-auto max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-2xl overflow-y-auto rounded-xl border border-accent/20 bg-[#0d1218] p-4 text-ink shadow-panel backdrop:bg-black/80 sm:w-[calc(100%_-_2rem)] sm:p-6"
      @cancel.prevent="closePushPreview">
      <header class="flex items-start justify-between gap-3 border-b border-line pb-4">
        <div class="min-w-0">
          <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">Safe Git push</p>
          <h2 id="push-preview-title" class="mt-1 text-lg font-semibold">GitHub에 반영</h2>
        </div>
        <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent disabled:opacity-50" :disabled="safePush.executeStatus.value === 'running'" @click="closePushPreview">취소</button>
      </header>
      <p id="push-preview-description" class="mt-4 rounded-lg border border-sky-300/20 bg-sky-300/[0.06] p-3 text-sm leading-6 text-sky-100">
        현재 local commit만 설정된 upstream으로 반영합니다.<br>History를 강제로 변경하지 않으며 force push를 사용하지 않습니다.
      </p>

      <div v-if="safePush.previewStatus.value === 'loading'" class="my-8 text-center text-sm text-muted" role="status">원격 branch 상태를 새로 확인하는 중입니다...</div>
      <div v-else-if="safePush.preview.value" class="mt-4">
        <dl class="grid gap-3 rounded-xl border border-line bg-black/10 p-4 text-xs sm:grid-cols-2">
          <div><dt class="text-muted">프로젝트</dt><dd class="mt-1 font-medium text-ink">{{ safePush.preview.value.projectName }}</dd></div>
          <div><dt class="text-muted">현재 branch</dt><dd class="mt-1 font-mono text-ink">{{ safePush.preview.value.branch }}</dd></div>
          <div><dt class="text-muted">Local HEAD</dt><dd class="mt-1 font-mono text-ink">{{ safePush.preview.value.currentHeadShortSha }}</dd></div>
          <div><dt class="text-muted">Upstream</dt><dd class="mt-1 font-mono text-ink">{{ safePush.preview.value.upstream }}</dd></div>
          <div><dt class="text-muted">Remote HEAD</dt><dd class="mt-1 font-mono text-ink">{{ safePush.preview.value.remoteHeadShortSha }}</dd></div>
          <div><dt class="text-muted">Fresh 비교</dt><dd class="mt-1 font-mono text-ink">ahead {{ safePush.preview.value.ahead }} · behind {{ safePush.preview.value.behind }}</dd></div>
        </dl>

        <section v-if="safePush.preview.value.commitsToPush.length" class="mt-4 rounded-xl border border-line p-4" aria-label="Push될 commit 목록">
          <div class="flex items-center justify-between gap-3"><h3 class="text-sm font-semibold">GitHub에 반영할 commit</h3><span class="font-mono text-xs text-accent">{{ safePush.preview.value.ahead }}개</span></div>
          <ol class="mt-3 divide-y divide-line/70">
            <li v-for="commit in safePush.preview.value.commitsToPush" :key="commit.sha" class="grid gap-1 py-2.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-3">
              <span class="font-mono text-xs text-accent">{{ commit.shortSha }}</span><span class="break-words text-xs text-ink">{{ commit.subject }}</span>
            </li>
          </ol>
          <p v-if="safePush.preview.value.ahead > safePush.preview.value.commitsToPush.length" class="mt-2 text-[11px] text-muted">최근 {{ safePush.preview.value.commitsToPush.length }}개만 표시합니다.</p>
        </section>

        <p v-if="safePush.preview.value.blocker" class="mt-3 rounded-lg border border-rose-300/25 bg-rose-300/[0.07] p-3 text-sm text-rose-100" role="alert">실행 차단 · {{ pushBlockerLabel(safePush.preview.value.blocker) }}</p>
        <p v-else-if="safePush.executeStatus.value !== 'succeeded'" class="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/[0.05] p-3 text-sm leading-6 text-amber-100">
          이 작업은 현재 local commit {{ safePush.preview.value.ahead }}개를 {{ safePush.preview.value.upstream }}에 push합니다.<br>실행 직전에 local HEAD, upstream, remote HEAD와 fast-forward 관계를 다시 확인합니다.
        </p>

        <div v-if="safePush.result.value" class="mt-4 rounded-xl border border-accent/25 bg-accent/[0.06] p-4" role="status">
          <p class="font-semibold text-accent">GitHub 반영 완료</p>
          <p class="mt-2 text-sm text-ink"><span class="font-mono">{{ safePush.result.value.upstream }}</span>이 <span class="font-mono text-accent">{{ safePush.result.value.remoteHeadShortSha }}</span>까지 업데이트되었습니다.</p>
        </div>
      </div>
      <p v-if="safePush.errorMessage.value" class="mt-4 rounded-lg border border-rose-300/25 bg-rose-300/[0.07] p-3 text-sm text-rose-100" role="alert">{{ safePush.errorMessage.value }}</p>

      <footer class="mt-5 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <button type="button" class="min-h-10 rounded-lg border border-line px-4 text-sm text-ink focus:ring-2 focus:ring-accent disabled:opacity-50" :disabled="safePush.executeStatus.value === 'running'" @click="closePushPreview">{{ safePush.executeStatus.value === 'succeeded' ? '닫기' : '취소' }}</button>
        <button v-if="safePush.executeStatus.value !== 'succeeded'" type="button" class="min-h-10 rounded-lg border border-accent/35 bg-accent/[0.1] px-4 text-sm font-medium text-accent hover:bg-accent/[0.15] focus:ring-2 focus:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!safePush.preview.value?.canPush || safePush.executeStatus.value === 'running'" @click="executePush">{{ safePush.executeStatus.value === 'running' ? '반영 중...' : 'GitHub에 반영' }}</button>
      </footer>
    </dialog>
    <dialog ref="changesDialog" aria-labelledby="changes-title" aria-describedby="changes-description"
      class="m-auto max-h-[88dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-xl border border-line bg-[#0d1218] p-5 text-ink shadow-panel backdrop:bg-black/70"
      @cancel.prevent="closeChanges">
      <template v-if="changesProject">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-200">Git working tree</p>
            <h2 id="changes-title" class="mt-1 break-words text-lg font-semibold">변경 파일 · {{ changesProject.name }}</h2>
          </div>
          <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent" @click="closeChanges">닫기</button>
        </div>
        <p id="changes-description" class="mt-2 text-xs leading-5 text-muted">파일 상태와 저장소 기준 상대 경로만 표시합니다. 파일 내용과 diff는 읽거나 표시하지 않습니다.</p>
        <ul class="mt-4 divide-y divide-line/70 overflow-hidden rounded-lg border border-line/80">
          <li v-for="file in changedFiles(changesProject)" :key="`${file.path}:${file.statuses.join(',')}`" class="px-3 py-3 sm:flex sm:items-start sm:gap-3">
            <div class="flex shrink-0 flex-wrap gap-1.5 sm:w-40">
              <span v-for="status in file.statuses" :key="status" class="rounded-md border px-2 py-0.5 text-[10px] font-medium" :class="fileStatusTone(status)">
                {{ fileStatusLabel(status) }}
              </span>
            </div>
            <p class="mt-2 min-w-0 break-all font-mono text-xs leading-5 text-ink sm:mt-0">{{ file.path }}</p>
          </li>
        </ul>
      </template>
    </dialog>
    <dialog ref="workContextDialog" aria-labelledby="work-context-title" aria-describedby="work-context-description"
      class="m-auto max-h-[92dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-xl border border-line bg-[#0d1218] p-5 text-ink shadow-panel backdrop:bg-black/70"
      @cancel.prevent="requestCloseWorkContext">
      <form v-if="editor.project.value" @submit.prevent="saveWorkContext">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">사용자 작성 · 이 기기에만 저장</p>
            <h2 id="work-context-title" class="mt-1 break-words text-lg font-semibold">작업 문맥 · {{ editor.project.value.name }}</h2>
          </div>
          <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent" @click="requestCloseWorkContext">닫기</button>
        </div>
        <p id="work-context-description" class="mt-2 text-xs text-muted">다음에 바로 이어서 작업하는 데 필요한 내용만 기록하세요.</p>

        <label for="current-focus" class="mt-5 block text-xs font-medium text-ink">현재 작업</label>
        <p class="mt-1 text-xs text-muted">지금 이 프로젝트에서 집중하고 있는 작업</p>
        <textarea id="current-focus" v-model="editor.draft.value.currentFocus" :maxlength="WORK_CONTEXT_LIMITS.currentFocus" rows="2"
          placeholder="예: 대시보드 한국어 UX 다듬기" class="mt-2 w-full resize-y rounded-lg border border-line bg-black/20 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40" />

        <fieldset class="mt-5">
          <div class="flex items-center justify-between gap-3">
            <legend class="text-xs font-medium text-ink">다음 작업</legend>
            <button type="button" class="min-h-9 rounded-lg border border-line px-3 text-xs text-ink focus:ring-2 focus:ring-accent"
              :disabled="editor.draft.value.actions.length >= WORK_CONTEXT_LIMITS.actions" @click="editor.addAction">작업 추가</button>
          </div>
          <p class="mt-1 text-xs text-muted">앞으로 이어서 할 작업</p>
          <p v-if="!editor.draft.value.actions.length" class="mt-2 rounded-lg border border-dashed border-line px-3 py-4 text-xs text-muted">구체적인 다음 단계를 추가해 보세요. 완료한 작업은 최근 기록으로 남습니다.</p>
          <div v-else class="mt-2 space-y-2">
            <div v-for="action in editor.draft.value.actions" :key="action.id" class="flex items-start gap-2 rounded-lg border border-line/80 p-2">
              <input v-model="action.completed" type="checkbox" class="mt-3 h-4 w-4 accent-emerald-400" :aria-label="`${action.text || '이름 없는 작업'} ${action.completed ? '완료 취소' : '완료'}`">
              <input v-model="action.text" :maxlength="WORK_CONTEXT_LIMITS.actionText" required class="min-h-10 min-w-0 flex-1 rounded-md border border-line bg-black/20 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40"
                :class="action.completed ? 'text-muted line-through' : 'text-ink'" aria-label="작업 내용" placeholder="다음 작업">
              <button type="button" class="min-h-10 shrink-0 rounded-md px-2 text-xs text-muted hover:text-rose-300 focus:ring-2 focus:ring-accent" :aria-label="`${action.text || '이름 없는 작업'} 삭제`" @click="editor.removeAction(action.id)">삭제</button>
            </div>
          </div>
          <p v-if="editor.draft.value.actions.filter(action => action.completed).length" class="mt-2 text-xs text-muted">
            최근 완료 {{ editor.draft.value.actions.filter(action => action.completed).length }}개를 보관 중입니다.
          </p>
        </fieldset>

        <div class="mt-5 flex items-center justify-between gap-3">
          <label for="work-blocker" class="block text-xs font-medium text-ink">막힌 점 <span class="font-normal text-muted">· 사용자 작성, 자동 감지 아님</span></label>
          <button v-if="editor.draft.value.blocker" type="button" class="shrink-0 rounded-md px-2 py-1 text-xs text-muted hover:text-ink focus:ring-2 focus:ring-accent" @click="editor.clearBlocker">비우기</button>
        </div>
        <p class="mt-1 text-xs text-muted">진행을 막고 있는 문제가 있을 때만 작성하세요. 없다면 비워두세요.</p>
        <textarea id="work-blocker" v-model="editor.draft.value.blocker" :maxlength="WORK_CONTEXT_LIMITS.blocker" rows="2"
          placeholder="예: API 응답 형식 확인 필요" class="mt-2 w-full resize-y rounded-lg border border-line bg-black/20 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40" />

        <label for="work-notes" class="mt-5 block text-xs font-medium text-ink">메모</label>
        <p class="mt-1 text-xs text-muted">Codex에 넘기거나 나중에 참고할 작업 메모</p>
        <textarea id="work-notes" v-model="editor.draft.value.notes" :maxlength="WORK_CONTEXT_LIMITS.notes" rows="5"
          placeholder="결정 사항, 주의할 점, 기억할 상태를 기록하세요." class="mt-2 w-full resize-y rounded-lg border border-line bg-black/20 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40" />

        <div class="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button type="submit" class="min-h-10 rounded-lg border border-accent/30 bg-accent/10 px-4 text-sm text-accent focus:ring-2 focus:ring-accent disabled:opacity-50"
            :disabled="editor.saveStatus.value === 'saving' || !workContextFormValid">{{ editor.saveStatus.value === 'saving' ? '저장 중...' : '저장' }}</button>
          <button type="button" class="min-h-10 rounded-lg border border-line px-4 text-sm text-ink focus:ring-2 focus:ring-accent" @click="requestCloseWorkContext">취소</button>
          <button v-if="workContextFor(editor.project.value.id)" type="button" class="min-h-10 rounded-lg px-3 text-xs text-muted hover:text-rose-300 focus:ring-2 focus:ring-accent" @click="clearWorkContext">작업 문맥 비우기</button>
          <p role="status" aria-live="polite" class="text-xs text-muted">
            {{ editor.saveStatus.value === 'saved' ? '이 기기에 저장됨' : editor.saveStatus.value === 'failed' ? '저장하지 못했습니다. 작성 중인 내용은 그대로 있습니다.' : editor.isDirty.value ? '저장하지 않은 변경 사항' : '' }}
          </p>
        </div>
      </form>
    </dialog>
    <dialog ref="handoffDialog" aria-labelledby="handoff-title" aria-describedby="handoff-description"
      class="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-xl border border-line bg-[#0d1218] p-5 text-ink shadow-panel backdrop:bg-black/70"
      @cancel.prevent="closeHandoff">
      <template v-if="handoff.preview.value">
        <div class="flex items-start justify-between gap-3">
          <h2 id="handoff-title" class="min-w-0 break-words text-lg font-semibold">Codex 작업 이어가기 · {{ handoff.preview.value.name }}</h2>
          <button autofocus type="button" class="min-h-10 shrink-0 rounded-lg border border-line px-3 text-sm focus:ring-2 focus:ring-accent" @click="closeHandoff">닫기</button>
        </div>
        <p id="handoff-description" class="mt-2 text-xs text-muted">현재 상태와 작업 문맥을 확인한 뒤 새 Codex 작업에 복사하세요. 자동으로 전송되지 않습니다.</p>
        <label for="handoff-preview" class="mt-4 block text-xs text-muted">내용 미리보기</label>
        <textarea id="handoff-preview" readonly :value="handoff.preview.value.text"
          class="mt-2 h-[50dvh] w-full min-w-0 resize-y rounded-lg border border-line bg-black/20 p-3 font-mono text-xs leading-6 focus:outline-none focus:ring-2 focus:ring-accent/40" />
        <div class="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" class="min-h-10 rounded-lg border border-accent/30 bg-accent/10 px-4 text-sm text-accent focus:ring-2 focus:ring-accent disabled:opacity-50"
            :disabled="handoff.copyStatus.value === 'copying'" @click="copyHandoff">복사</button>
          <p role="status" aria-live="polite" class="text-xs text-muted">{{ handoff.copyStatus.value === 'copied' ? '복사됨' : handoff.copyStatus.value === 'failed' ? '복사하지 못했습니다. 미리보기 내용을 선택해 직접 복사하세요.' : handoff.copyStatus.value === 'copying' ? '복사 중...' : '' }}</p>
        </div>
      </template>
    </dialog>
  </div>
</template>
