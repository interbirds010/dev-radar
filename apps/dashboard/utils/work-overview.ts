import type { ProjectHealthSummary, ProjectOverview, WorkContext } from '@dev-radar/shared'

export interface CurrentWorkItem {
  projectId: string
  projectName: string
  currentFocus: string
  runtimeStatus: ProjectOverview['runtime']['status']
}

export interface NextWorkItem {
  projectId: string
  projectName: string
  action: string
  remaining: number
}

export interface BlockedWorkItem {
  projectId: string
  projectName: string
  blocker: string
}

export interface AttentionWorkItem {
  projectId: string
  projectName: string
  health: ProjectHealthSummary
}

export interface CompletedWorkItem {
  projectId: string
  projectName: string
  actionId: string
  action: string
  completedAt: string
}

export interface PersonalWorkOverview {
  current: CurrentWorkItem[]
  next: NextWorkItem[]
  blocked: BlockedWorkItem[]
  attention: AttentionWorkItem[]
  completed: CompletedWorkItem[]
}

export function buildPersonalWorkOverview(
  projects: readonly ProjectOverview[],
  contexts: readonly WorkContext[],
  healthByProjectId: ReadonlyMap<string, ProjectHealthSummary>,
): PersonalWorkOverview {
  const contextByProjectId = new Map(contexts.map(context => [context.projectId, context]))
  const current: CurrentWorkItem[] = []
  const next: NextWorkItem[] = []
  const blocked: BlockedWorkItem[] = []
  const attention: AttentionWorkItem[] = []
  const completed: Array<CompletedWorkItem & { projectIndex: number, actionIndex: number }> = []

  projects.forEach((project, projectIndex) => {
    const context = contextByProjectId.get(project.id)
    const focus = context?.currentFocus?.trim()
    if (focus) {
      current.push({ projectId: project.id, projectName: project.name, currentFocus: focus, runtimeStatus: project.runtime.status })
    }

    const pending = context?.actions.filter(action => !action.completed && action.text.trim()) ?? []
    if (pending[0]) {
      next.push({ projectId: project.id, projectName: project.name, action: pending[0].text.trim(), remaining: pending.length - 1 })
    }

    const blocker = context?.blocker?.trim()
    if (blocker) blocked.push({ projectId: project.id, projectName: project.name, blocker })

    const health = healthByProjectId.get(project.id)
    if (health?.status === 'attention') attention.push({ projectId: project.id, projectName: project.name, health })

    context?.actions.forEach((action, actionIndex) => {
      if (!action.completed || !action.completedAt || !action.text.trim()) return
      const timestamp = new Date(action.completedAt).getTime()
      if (!Number.isFinite(timestamp)) return
      completed.push({
        projectId: project.id,
        projectName: project.name,
        actionId: action.id,
        action: action.text.trim(),
        completedAt: action.completedAt,
        projectIndex,
        actionIndex,
      })
    })
  })

  return {
    current,
    next,
    blocked,
    attention,
    completed: completed
      .sort((left, right) => new Date(right.completedAt).getTime() - new Date(left.completedAt).getTime()
        || left.projectIndex - right.projectIndex
        || left.actionIndex - right.actionIndex)
      .slice(0, 5)
      .map(({ projectIndex: _projectIndex, actionIndex: _actionIndex, ...item }) => item),
  }
}
