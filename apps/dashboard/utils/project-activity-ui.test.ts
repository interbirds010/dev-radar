import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const app = readFileSync(new URL('../app.vue', import.meta.url), 'utf8')

describe('project activity UI contract', () => {
  it('keeps Project Detail activity beside existing product responsibilities', () => {
    for (const label of [
      'Project Pulse', '최근 활동', '마지막 확인 이후', '변경 파일', 'GitHub 상태', 'Work Context',
      '빠른 실행', 'Codex 작업 이어가기', '이 커밋 변경 되돌리기', 'GitHub에 반영',
    ]) expect(app).toContain(label)
  })

  it('keeps the dashboard summary compact instead of rendering a timeline per card', () => {
    expect(app).toContain('Project Pulse · 자동 감지')
    expect(app.match(/<h3 class="text-sm font-semibold text-ink">최근 활동<\/h3>/g)).toHaveLength(1)
  })

  it('uses bounded dialog and responsive, wrapping activity layouts for desktop and mobile', () => {
    expect(app).toContain('max-h-[94dvh]')
    expect(app).toContain('w-[calc(100%_-_1rem)]')
    expect(app).toContain('sm:grid-cols-2 lg:grid-cols-5')
    expect(app).toContain('sm:grid-cols-[6.25rem_5.5rem_minmax(0,1fr)_auto]')
    expect(app).toContain('min-w-0')
    expect(app).toContain('break-words')
  })
})
