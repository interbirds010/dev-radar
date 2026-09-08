# DevRadar

DevRadar is a local-first control center for seeing the state of development projects and their Git, runtime, and GitHub activity in one place.

The current local dashboard combines bounded repository discovery, Git status, and Windows runtime and port inspection into a searchable project overview. The Koa agent remains localhost-only.

## Requirements

- Node.js 20 or newer
- pnpm 11
- GitHub CLI (`gh`) for remote metadata

GitHub integration uses the active local GitHub CLI account. Run `gh auth status` to verify it, or `gh auth login` yourself if authentication is required. DevRadar does not start an interactive login and does not copy or store the CLI token. Local project, Git, and runtime status continue to work when GitHub is unavailable.

## Commands

```powershell
pnpm install
pnpm dev
```

The dashboard is available at `http://localhost:3000` and the local agent listens at `http://127.0.0.1:47831`.

On Windows, install the background service once to keep DevRadar running independently of a terminal and restart it after sign-in:

```powershell
pnpm service:install
pnpm service:status
```

Run either service independently when needed:

```powershell
pnpm dev:dashboard
pnpm dev:agent
pnpm build
pnpm test
pnpm typecheck
```

The dashboard never reads the filesystem, Git, processes, or GitHub CLI directly. All system and provider access belongs in the agent. GitHub access is read-only and its slower 45-second cache is separate from local freshness.

The agent scans the current user's `Documents` directory by default. Override it before starting the agent when needed:

```powershell
$env:DEVRADAR_SCAN_ROOT = 'D:\\Development'
$env:DEVRADAR_SCAN_MAX_DEPTH = '4'
pnpm dev
```

`DEVRADAR_SCAN_MAX_DEPTH` accepts values from 1 through 8 and defaults to 4.
