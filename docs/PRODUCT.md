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
- 실행 중, working tree 변경, 주의 필요 상태로 필터링한다.
- conflict, Git/runtime 검사 실패, local tracking ref의 behind 상태를 주의 필요 신호로 취급한다.
- 주의 필요도, 최근 commit, 이름 기준 정렬을 지원한다.
- 마지막 갱신 시각과 각 inspector의 수집 시간을 표시한다.
- 검색 결과 없음, agent 연결 끊김, 로딩, repository 없음 상태를 구분한다.

## GitHub project overview

- local runtime/Git과 GitHub remote freshness를 별도 섹션과 별도 수집 주기로 보여준다.
- GitHub repository, default branch HEAD, 최근 remote 갱신 시각, open PR, 내 review request, default branch CI를 프로젝트 단위로 결합한다.
- review request와 failing CI를 상위 action queue와 필터로 제공한다.
- GitHub CLI 미설치, 미인증, timeout, 비 GitHub origin은 로컬 모니터링을 중단시키지 않는다.
- 현재 integration은 read-only이며 fetch, PR write, merge, comment, issue 관리를 수행하지 않는다.
