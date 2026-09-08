# Roadmap

- **Batch 0 — Foundation:** 모노레포, Dashboard, Local Agent, shared type, health 연결
- **Batch 1 — Local Project Discovery (complete):** bounded repository 탐색, `/projects`, Dashboard 목록
- **Batch 2 — Local Git Inspector (complete):** branch, commit, working tree, local tracking 상태
- **Batch 3 — Runtime / Port Inspector (complete):** Windows process tree와 실제 LISTEN port 연결
- **Batch 4 — Dashboard Project Overview (complete):** 전체 요약, 검색, 상태 필터, 우선순위 정렬, 프로젝트별 통합 상태 화면
- **Batch 5 — GitHub Integration (complete):** GitHub repository/default branch HEAD, PR/review, CI, remote freshness
- **Batch 6 — Project Health (in progress):** 상태 신호의 요약과 변화 감지
  - **Batch 6A — Explainable Project Health V1 (complete):** 명시적 issue/severity, source coverage, Health filter/sort
  - **Batch 6B — Snapshot / Change Detection (pending):** 이전 상태 저장, history와 의미 있는 상태 변화 감지의 필요성 검증 및 구현
- **Batch 7A — Codex Handoff Prompt V1 (complete):** 현재 metadata 기반 한국어 prompt preview와 수동 copy. 후속 확장은 실제 사용 후 판단한다.
- **Batch 7B — Local Project Work Context (complete):** 프로젝트별 focus, next action, blocker, notes의 local-only 저장과 Dashboard/Handoff 결합. 범용 task manager와 cloud sync는 범위 밖이다.
- **Batch 7C — Korean Dashboard UX (complete):** 자동 감지 상태, 작업 문맥 편집, empty state, Codex Handoff 화면을 한국어 기본 UI로 정리하고 카드의 작업 우선순위를 명확히 했다.
- **Batch 8A — Personal Work Overview (complete):** 기존 Work Context와 Health snapshot을 재사용해 현재 작업, 다음 작업, 막힌 점, 자동 감지 확인 필요, 최근 완료를 프로젝트 목록 위에서 요약한다.
- **Batch 8+ — Cloud / Account / Team / SaaS:** 로컬 제품 검증 후 확장 여부 검토
