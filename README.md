# Deployer

Self-hosted deployment platform: a Bun/Turborepo monorepo with a Next.js
dashboard, an oRPC BFF over NestJS services, a CLI, the first-run setup flow and
a hosted setup relay.

## Stack

- **Web**: Next.js App Router (`apps/dashboard`, `apps/setup`)
- **API**: NestJS + oRPC contracts (`apps/api/tier/*`)
- **Auth**: Better Auth
- **DB**: PostgreSQL + Drizzle (global), SQLite (node-local)
- **Runtime**: Docker / Docker Swarm
- **Monorepo**: Turborepo + Bun workspaces
- **Toolchain**: Bun >= 1.5.0 (`bun lint`, `bun fmt`, `bun check`)
- **Docs**: Fumadocs (`apps/doc`)

## Quick start

```bash
bun install
bun run dev          # Docker-orchestrated full stack
# or
bun run dev:local    # local Turbo dev (Postgres/Redis still needed)
```

In the compose dev stack, the first boot opens the setup flow at
`http://setup.deployer.localhost`; the dashboard is on
`http://web.deployer.localhost`. Everything is served through a loopback-only
Traefik, so no app port is exposed to the LAN.

## Validate

Deployer requires Bun >= 1.5.0 (`packageManager` is `bun@1.5.0`). Workspaces use
Bun's built-in lint, format and type-check tooling; see
[`docs/bun-1.5.md`](./docs/bun-1.5.md).

```bash
bun run check                 # compile → lint → test → type-check
bun run check:self-contained  # product boundary + vendored org packages
bun run type-check            # Turbo type-check (`bun check --no-script`)
bun run lint                  # Turbo lint (`bun lint --no-script --type-aware`)
bun run format:check          # Turbo format check (`bun fmt --check .`)
bun run lint:staged           # staged-file lint
bun run format:staged         # format staged files
bun run format:check:staged   # staged-file format check (same as pre-commit)
```

The Bun 1.5 compatibility gates are root scripts `bun run test:bun-1-5` and
`bun run check:bun-1-5`, wired into CI.

`bun run product` lists the mounted products and their scripts.

## Layout

```text
apps/
  api/tier/     bff, health, identity, project, runtime, fleet, node-agent, orchestrator
  dashboard/    operator console
  setup/        first-run wizard host
  setup/ui/     static first-run wizard artifact
  cli/          deployer CLI
  relay/        hosted setup relay
  mcp/          read-only MCP server
  doc/          documentation site
packages/       contracts, auth, database, docker, effect, mesh, nest, runtime libraries
tooling/        ESLint, Vitest and dependency-builder configs
infra/docker/   Dockerfiles and compose stacks
docs/           architecture, runbooks and QA notes
```

## Documentation

- Published docs: [`apps/doc/content/docs/index.mdx`](./apps/doc/content/docs/index.mdx)
- Architecture: [`docs/architecture/README.md`](./docs/architecture/README.md)
- Bun 1.5 toolchain: [`docs/bun-1.5.md`](./docs/bun-1.5.md)
- Agent rules: [`AGENTS.md`](./AGENTS.md), plus the nearest scoped `AGENTS.md`

## Contributing

1. Follow the root and scoped `AGENTS.md` instructions.
2. Keep contracts, API implementation and the dashboard aligned.
3. Update the docs and the nearest `AGENTS.md` in the same change.

## License

MIT
