import { ref } from 'vue'
import { formatHandoff, type HandoffInput } from '../utils/handoff'

export function useHandoff() {
  const preview = ref<{ name: string, text: string } | null>(null)
  const copyStatus = ref<'idle' | 'copying' | 'copied' | 'failed'>('idle')
  let revision = 0
  function open(input: HandoffInput): void {
    revision += 1
    preview.value = { name: input.project.name, text: formatHandoff(input) }
    copyStatus.value = 'idle'
  }
  function close(): void {
    revision += 1
    preview.value = null
    copyStatus.value = 'idle'
  }
  async function copy(write: (text: string) => Promise<void>): Promise<void> {
    if (!preview.value || copyStatus.value === 'copying') return
    const current = revision
    copyStatus.value = 'copying'
    try {
      await write(preview.value.text)
      if (current === revision) copyStatus.value = 'copied'
    } catch {
      if (current === revision) copyStatus.value = 'failed'
    }
  }
  return { preview, copyStatus, open, close, copy }
}
