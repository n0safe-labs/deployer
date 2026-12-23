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

## Environment

`.env.example` is the committed template for these local quickstart variables;
keep secrets out of it. `bun run init` generates `.env` from `.env.template`,
and runtime configuration (database URL, auth secrets, mesh settings) lives in
the database after bootstrap rather than in env vars.

| Variable               | Purpose                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| `COMPOSE_PROJECT_NAME` | Compose project name used to isolate containers.                              |
| `COMPOSE_PROFILES`     | Compose profile(s) to start: `all`, `api`, `web`, `setup`, `doc`, `services`. |
| `DEPLOYER_PREFIX`      | Optional tenant prefix for `api.<prefix>deployer.localhost` hostnames.        |
| `AUTH_BASE_DOMAIN`     | Parent domain shared by the API and web session cookie.                       |
| `NEXT_PUBLIC_API_URL`  | URL where the platform API answers.                                           |
| `API_PORT`             | Port the platform API listens on.                                             |
| `NEXT_PUBLIC_APP_URL`  | URL where the dashboard answers.                                              |
| `NEXT_PUBLIC_APP_PORT` | Port the dashboard listens on.                                                |
| `SETUP_DATABASE_URL`   | PostgreSQL URL written to `node_config` on first boot (optional).             |
| `ADMIN_BOOTSTRAP`      | Unattended default admin mode: `auto`, `true`, or `false`.                    |
| `NODE_ENV`             | Environment mode; `development` for the local quickstart.                     |

## Validate

```bash
bun run check                 # compile → lint → test → type-check
bun run check:self-contained  # product boundary + vendored org packages
bun run format:check
```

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
- Agent rules: [`AGENTS.md`](./AGENTS.md), plus the nearest scoped `AGENTS.md`

## Contributing

1. Follow the root and scoped `AGENTS.md` instructions.
2. Keep contracts, API implementation and the dashboard aligned.
3. Update the docs and the nearest `AGENTS.md` in the same change.

## License

MIT
