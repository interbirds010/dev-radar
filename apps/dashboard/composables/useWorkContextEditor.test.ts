import { describe, expect, it } from 'vitest'
import type { WorkContext } from '@dev-radar/shared'
import { useWorkContextEditor } from './useWorkContextEditor'

const context: WorkContext = {
  projectId: 'repo_a', currentFocus: 'Focus', blocker: null, notes: 'Notes',
  createdAt: '2026-09-08T00:00:00Z', updatedAt: '2026-09-08T01:00:00Z',
  actions: [{ id: 'old', text: 'Existing', completed: false, createdAt: '2026-09-08T00:00:00Z', completedAt: null }],
}

describe('Work Context editor', () => {
  it('tracks drafts, action edits and unsaved close state without mutating the stored snapshot', () => {
    const editor = useWorkContextEditor(() => 'new-action')
    editor.open({ id: 'repo_a', name: 'Same name' }, context)
    expect(editor.isDirty.value).toBe(false)
    editor.draft.value.currentFocus = 'Changed'
    editor.addAction()
    editor.draft.value.actions[1]!.text = 'Next'
    editor.draft.value.actions[0]!.completed = true
    expect(editor.isDirty.value).toBe(true)
    expect(context.currentFocus).toBe('Focus')
    expect(context.actions[0]!.completed).toBe(false)
    editor.removeAction('old')
    expect(editor.draft.value.actions.map(action => action.id)).toEqual(['new-action'])
    editor.draft.value.blocker = 'Waiting for a decision'
    editor.clearBlocker()
    expect(editor.draft.value.blocker).toBeNull()
  })

  it('resets after save and close/reopen while preserving a failed draft', () => {
    const editor = useWorkContextEditor(() => 'new')
    editor.open({ id: 'repo_a', name: 'A' }, context)
    editor.draft.value.notes = 'Unsaved after failure'
    editor.saveStatus.value = 'failed'
    expect(editor.draft.value.notes).toBe('Unsaved after failure')
    editor.saved({ ...context, notes: 'Saved' })
    expect(editor.isDirty.value).toBe(false)
    expect(editor.saveStatus.value).toBe('saved')
    editor.close()
    expect(editor.project.value).toBeNull()
    editor.open({ id: 'repo_b', name: 'A' }, null)
    expect(editor.draft.value).toEqual({ currentFocus: null, actions: [], blocker: null, notes: null })
  })
})
