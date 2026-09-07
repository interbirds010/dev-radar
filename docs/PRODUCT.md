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
