import { computed, ref } from 'vue'
import type { WorkContext, WorkContextSaveInput } from '@dev-radar/shared'

export interface WorkContextDraft extends WorkContextSaveInput {}

function fromContext(context: WorkContext | null): WorkContextDraft {
  return {
    currentFocus: context?.currentFocus ?? null,
    actions: context?.actions.map(({ id, text, completed }) => ({ id, text, completed })) ?? [],
    blocker: context?.blocker ?? null,
    notes: context?.notes ?? null,
  }
}

export function useWorkContextEditor(createId: () => string = () => crypto.randomUUID()) {
  const project = ref<{ id: string, name: string } | null>(null)
  const draft = ref<WorkContextDraft>(fromContext(null))
  const baseline = ref(JSON.stringify(draft.value))
  const saveStatus = ref<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const isDirty = computed(() => project.value !== null && JSON.stringify(draft.value) !== baseline.value)

  function open(selected: { id: string, name: string }, context: WorkContext | null): void {
    project.value = selected
    draft.value = fromContext(context)
    baseline.value = JSON.stringify(draft.value)
    saveStatus.value = 'idle'
  }
  function addAction(): void {
    draft.value.actions.push({ id: createId(), text: '', completed: false })
  }
  function removeAction(id: string): void {
    draft.value.actions = draft.value.actions.filter(action => action.id !== id)
  }
  function clearBlocker(): void {
    draft.value.blocker = null
  }
  function saved(context: WorkContext): void {
    draft.value = fromContext(context)
    baseline.value = JSON.stringify(draft.value)
    saveStatus.value = 'saved'
  }
  function close(): void {
    project.value = null
    draft.value = fromContext(null)
    baseline.value = JSON.stringify(draft.value)
    saveStatus.value = 'idle'
  }
  return { project, draft, saveStatus, isDirty, open, addAction, removeAction, clearBlocker, saved, close }
}
