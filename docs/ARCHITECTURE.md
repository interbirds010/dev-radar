# Architecture

## Batch 0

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

Dashboard와 Local Agent는 분리한다. Dashboard는 운영체제 정보를 직접 읽지 않고 Local Agent API만 사용한다. Agent는 `127.0.0.1`에만 bind하며, Batch 0에서는 `/health`만 제공한다. filesystem, git, process, port inspector는 후속 Batch에서 추가한다.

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
