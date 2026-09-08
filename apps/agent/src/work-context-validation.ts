import type { WorkContextSaveInput } from '@dev-radar/shared'

export function parseWorkContextInput(value: unknown): WorkContextSaveInput {
  if (!isExactObject(value, ['currentFocus', 'actions', 'blocker', 'notes']) || !Array.isArray(value.actions)) {
    throw new TypeError('Invalid Work Context body')
  }
  if (!isNullableString(value.currentFocus) || !isNullableString(value.blocker) || !isNullableString(value.notes)) {
    throw new TypeError('Invalid Work Context text')
  }
  const actions = value.actions.map((action) => {
    if (!isExactObject(action, ['id', 'text', 'completed'])
      || typeof action.id !== 'string' || typeof action.text !== 'string' || typeof action.completed !== 'boolean') {
      throw new TypeError('Invalid Work Context action')
    }
    return { id: action.id, text: action.text, completed: action.completed }
  })
  return { currentFocus: value.currentFocus, actions, blocker: value.blocker, notes: value.notes }
}

function isExactObject(value: unknown, allowedKeys: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).every(key => allowedKeys.includes(key))
    && allowedKeys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}
