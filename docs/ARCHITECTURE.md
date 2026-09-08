# Architecture

## Batch 1

```text
Dashboard
    │ localhost HTTP
    ▼
Local Agent
    │
    ├─ filesystem
    ├─ git
    ├─ process
    └─ port
```

Dashboard와 Local Agent는 분리한다. Dashboard는 운영체제 정보를 직접 읽지 않고 Local Agent API만 사용한다. Agent는 `127.0.0.1`에만 bind하며 `/health`와 `/projects`를 제공한다. 상세 git status, process, port inspector는 후속 Batch에서 추가한다.

## Local project discovery boundary

- 기본 scan root는 현재 사용자 home의 `Documents`이며 `DEVRADAR_SCAN_ROOT`로 변경할 수 있다.
- 기본 `maxDepth`는 4이고 1–8 범위에서 설정할 수 있다.
- directory entry 이름과 `.git` marker의 file/directory 여부만 읽는다. 소스 파일 내용은 읽지 않는다.
- `.git`이 발견되면 그 repository 아래로 더 내려가지 않는다.
- `node_modules`, build output, cache directory는 건너뛴다.
- symbolic link와 Windows junction은 따라가지 않아 순환을 방지한다.
- 개별 directory 오류는 제한된 warning으로 남기고 나머지 탐색을 계속한다.
- 결과는 15초 동안 process memory에 cache하며 Dashboard health polling과 분리한다.

## Local Git inspector boundary

- 모든 Git subprocess 실행은 Local Agent의 `git-adapter`에 격리한다.
- repository path와 Git arguments는 shell 문자열이 아닌 argument array로 전달한다.
- command timeout은 3초, stdout/stderr buffer는 64 KiB로 제한한다.
- 최대 4개 repository를 동시에 검사하며 Git 결과는 4초간 별도 cache한다.
- Dashboard의 명시적 refresh는 Git cache만 우회한다.
- status, local HEAD, remote URL, local upstream tracking ref만 읽는다.
- `fetch`, `pull`, `push`, `remote update`를 실행하지 않으므로 ahead/behind는 현재 로컬 tracking ref 기준이다.
- diff와 source contents, credential helper, token, SSH key는 읽지 않는다.
- remote URL의 userinfo, query, fragment는 API 응답 전에 제거한다.

## GitHub provider boundary

- Dashboard는 `gh`를 직접 실행하지 않고 Local Agent의 `/github-overview` batch endpoint만 호출한다.
- GitHub CLI 실행은 `github-adapter`, 응답 매핑은 `github-provider`, cache와 bounded concurrency는 `github-service`가 담당한다.
- provider는 read-only GraphQL repository/PR 조회와 default branch 기준 최근 Actions run 조회만 수행한다. diff, source, comment, merge 등 write 작업은 요청하지 않는다.
- origin URL parser는 일반 HTTPS, SCP-style SSH, `ssh://` GitHub URL을 지원한다. 다른 provider와 잘못된 remote는 오류 대신 `unsupported`로 취급한다.
- `gh` command timeout은 8초, repository concurrency는 3, GitHub metadata cache는 45초다. repository 하나의 실패는 다른 결과와 `/projects`에 영향을 주지 않는다.
- `gh auth status`와 현재 login만 확인하며 기존 GitHub CLI credential store를 사용한다. token, raw stderr, authorization metadata를 API, Dashboard, log에 전달하지 않는다.
- `/projects`의 local Git/runtime 결과와 `/github-overview`의 remote 결과는 분리되어 있다. local tracking ahead/behind는 저장된 tracking ref 기준이고 GitHub SHA는 조회 시점의 remote default branch HEAD다.
- SHA가 다르더라도 commit graph를 가져오지 않으므로 behind로 단정하지 않고 remote가 다르다는 사실만 표시한다. 자동 fetch는 수행하지 않는다.

## Explainable project health

- `/project-health`는 기존 Local Git, Runtime, GitHub 결과를 읽어 프로젝트별 `healthy`, `attention`, `unknown` 상태와 설명 가능한 issue 목록을 만든다.
- health evaluator는 임의 점수 대신 고정된 severity와 priority 규칙을 사용한다. conflict, failing CI, review request, local tracking behind, inspector unavailable를 actionable issue로 취급한다. dirty working tree는 다른 issue가 있을 때만 보조 정보로 포함한다.
- issue가 있으면 불완전한 provider coverage보다 우선해 `attention`으로 표시한다. issue가 없고 GitHub repository의 remote coverage가 unavailable, stale, partial이면 `unknown`으로 표시한다.
- GitHub를 지원하지 않는 local repository는 GitHub coverage를 `unsupported`로 기록하고 Local Git/Runtime만으로 평가한다.
- stale 기준은 GitHub metadata 수집 시각에서 120초다. 숫자 confidence, history, anomaly model은 사용하지 않는다.
- Dashboard는 `/projects`를 먼저 렌더링하고 `/github-overview` 다음에 `/project-health`를 요청한다. health endpoint는 기존 inspector/provider cache를 재사용하며 force refresh나 GitHub write/fetch를 수행하지 않는다.

## Windows runtime inspector boundary

- Local Agent의 OS adapter가 전체 process snapshot 1회와 TCP LISTEN snapshot 1회를 수집한다.
- project마다 OS command를 실행하지 않고, snapshot을 memory에서 project path evidence와 결합한다.
- command line에 정확한 project path boundary가 있는 process를 직접 연결하고 최대 8단계 자식 process에 ownership을 전파한다.
- 비슷한 이름이나 공용 runtime 이름만으로 연결하지 않으며 중첩 경로는 가장 구체적인 project만 선택한다.
- runtime snapshot command는 5초 timeout과 1 MiB buffer 제한을 사용하고 결과는 2초간 별도 cache한다.
- API에는 PID, parent PID, 안전한 executable 이름, LISTEN port만 제공한다. raw command line은 matching에만 사용하고 응답이나 로그에 포함하지 않는다.
- localhost URL은 project와 연결된 Nuxt/Vite 등 web runtime의 loopback 또는 wildcard LISTEN port에만 만든다.

## Codex Handoff V1

Codex Handoff V1은 Dashboard의 pure formatter가 기존 store metadata만 조합한다. 새 endpoint나 수집 명령 없이 Local/GitHub/Health 로딩 완료 후 생성하며, 최종 unavailable도 그대로 표현한다. Preview는 선택 순간의 문자열로 고정하고 Clipboard API 실패 시 수동 복사를 지원한다.

## Local Work Context storage

Work Context는 `%LOCALAPPDATA%\DevRadar\data\work-context.json`에 schema-versioned UTF-8 JSON으로 저장하며 `DEVRADAR_DATA_DIR`로 data directory를 변경할 수 있다. Agent는 process 내부 write를 직렬화하고 임시 파일을 완성한 뒤 rename하여 교체한다. malformed data는 덮어쓰지 않고 unavailable로 반환한다. 현재 발견된 deterministic project ID만 API로 읽고 수정할 수 있으며 감시 대상 repository에는 파일을 만들지 않는다. 이 사용자 작성 데이터는 Health evaluator와 분리되고 외부 동기화되지 않는다.

## Future direction

```text
Local Agent
    │ secure connection
    ▼
Cloud API
    │
    ▼
Web Dashboard
```

Cloud API, 계정, 팀, 외부 연결은 이번 Batch 범위가 아니다.

## Security boundary

Agent가 다룰 수 있는 metadata:

- repository path
- branch와 commit
- process와 port
- git status

수집하거나 전송하지 않는 정보:

- `.env` 내용
- source code 내용
- SSH private key
- access token과 API key
- credential

현재 Agent API 통신은 localhost 내부로 제한한다. GitHub metadata 조회만 기존 `gh` 인증으로 GitHub에 read-only 요청하며 source와 credential은 전송하거나 저장하지 않는다.
