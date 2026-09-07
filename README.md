# DevRadar

DevRadar is a local-first control center for seeing the state of development projects and their Git, runtime, and GitHub activity in one place.

Batch 0 establishes a Nuxt dashboard, a localhost-only Koa agent, shared types, and the connection between them. Project discovery and inspection are intentionally deferred.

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
