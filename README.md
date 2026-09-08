# DevRadar

DevRadar is a local-first control center for seeing the state of development projects and their Git, runtime, and GitHub activity in one place.

The current local dashboard combines bounded repository discovery, Git status, and Windows runtime and port inspection into a searchable project overview. The Koa agent remains localhost-only.

## Requirements

- Node.js 20 or newer
- pnpm 11

## Commands

```powershell
pnpm install
pnpm dev
```

The dashboard is available at `http://localhost:3000` and the local agent listens at `http://127.0.0.1:47831`.

Run either service independently when needed:

```powershell
pnpm dev:dashboard
pnpm dev:agent
pnpm build
pnpm test
pnpm typecheck
```

The dashboard never reads the filesystem, Git, or processes directly. All local-system access belongs in the agent.

The agent scans the current user's `Documents` directory by default. Override it before starting the agent when needed:

```powershell
$env:DEVRADAR_SCAN_ROOT = 'D:\\Development'
$env:DEVRADAR_SCAN_MAX_DEPTH = '4'
pnpm dev
```

`DEVRADAR_SCAN_MAX_DEPTH` accepts values from 1 through 8 and defaults to 4.
