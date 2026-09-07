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

GitHub 연동은 향후 별도 remote provider 계층으로 추가해 로컬 수집 책임과 분리한다.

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

현재 통신은 localhost 내부로 제한한다. 외부 전송 기능은 없다.
