# Product

## DevRadar

로컬 개발 프로젝트의 Git, Runtime, GitHub 상태를 자동 감지하여 한 화면에서 보여주는 개발 관제 도구.

## Primary users

- 여러 프로젝트를 동시에 관리하는 개인 개발자
- 프리랜서
- 디자인과 개발을 함께 하는 제작자
- 소규모 팀

## Core problem

프로젝트별 실행 여부, branch, dirty/ahead/behind 상태, localhost port를 각 도구에서 따로 확인해야 한다. 여기에 GitHub PR, CI, 팀 활동까지 분리되어 있어 작업을 재개할 때 현재 상태를 다시 파악하는 비용이 크다.

## Product principles

- Detect, don't make users type.
- Git repositories are discovered automatically from a configured local root.
- Local-first.
- Source code stays local.
- Git, GitHub, Runtime 정보를 프로젝트 단위로 결합한다.
- 개인 사용에서 검증한 뒤 팀과 SaaS로 확장한다.

## Dashboard project overview

- 전체 프로젝트 수, 실행 중인 프로젝트, 변경이 있는 프로젝트, 주의가 필요한 프로젝트, LISTEN port를 요약한다.
- 이름, 경로, branch, remote URL로 프로젝트를 검색한다.
- Health 상태, 실행 중, working tree 변경으로 필터링한다.
- 프로젝트별 HEALTH 영역에서 `healthy`, `attention`, `unknown`과 가장 중요한 조치 이유를 먼저 보여준다.
- conflict, failing CI, review request, local tracking behind, Git/runtime 검사 실패를 actionable issue로 취급한다. 일반적인 dirty working tree는 Changes로 보여주며 단독으로 Health 경고를 만들지 않는다.
- Health 우선순위, 최근 commit, 이름 기준 정렬을 지원한다.
- 마지막 갱신 시각과 각 inspector의 수집 시간을 표시한다.
- 검색 결과 없음, agent 연결 끊김, 로딩, repository 없음 상태를 구분한다.

## GitHub project overview

- local runtime/Git과 GitHub remote freshness를 별도 섹션과 별도 수집 주기로 보여준다.
- GitHub repository, default branch HEAD, 최근 remote 갱신 시각, open PR, 내 review request, default branch CI를 프로젝트 단위로 결합한다.
- review request와 failing CI를 상위 action queue와 필터로 제공한다.
- GitHub CLI 미설치, 미인증, timeout, 비 GitHub origin은 로컬 모니터링을 중단시키지 않는다.
- 현재 integration은 read-only이며 fetch, PR write, merge, comment, issue 관리를 수행하지 않는다.

## Explainable Project Health V1

- Local Git, Runtime, GitHub의 현재 snapshot을 결합하되 임의의 health score는 만들지 않는다.
- issue 목록, primary reason, source availability와 freshness로 판정 근거를 설명한다.
- remote metadata가 없거나 오래되어 정상 판정을 신뢰할 수 없으면 프로젝트 실패로 과장하지 않고 `unknown`과 coverage reason을 표시한다.
- runtime stopped, open PR 자체, CI none, GitHub 미지원, local/remote SHA 차이 자체는 issue가 아니다.

## Codex Handoff V1

프로젝트 카드의 Codex Handoff는 현재 수집된 metadata로 한국어 prompt를 생성한다. 사용자가 preview를 확인한 뒤 직접 복사하며 자동 전송하지 않는다. 갱신 중에는 생성할 수 없고, 열린 preview는 생성 당시 내용으로 고정된다.

## Local Project Work Context

Dashboard는 `자동 감지` 상태와 사용자가 작성한 `작업 문맥`을 분리해 보여준다. 작업 문맥은 현재 작업, 다음 작업, 막힌 점, 메모만 다루며 범용 task manager가 아니다. 데이터는 로컬에만 저장되고 외부로 동기화되지 않으며 Codex Handoff 미리보기에 참고 데이터로 포함된다.

## Personal Work Overview

Dashboard 상단은 기존 Work Context에서 현재 작업, 첫 번째 미완료 작업, 사용자가 기록한 막힌 점, 최근 완료를 파생하고 기존 Health snapshot에서 자동 감지상 확인이 필요한 프로젝트만 별도로 보여준다. Overview는 저장소나 API 계약을 추가하지 않으며 각 항목에서 기존 프로젝트 카드로 바로 이동한다.
