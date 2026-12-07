# Pull Request

## Description

Briefly describe what this PR does and why.

## Related issues

- Closes #
- Related to #

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Breaking change
- [ ] Documentation update
- [ ] Configuration / build
- [ ] Tests
- [ ] Refactor

## Affected areas

- [ ] API (`apps/api/tier/*`, `apps/api/shared`)
- [ ] Dashboard (`apps/dashboard`)
- [ ] Setup (`apps/setup`, `apps/setup/ui`)
- [ ] CLI / relay / MCP (`apps/cli`, `apps/relay`, `apps/mcp`)
- [ ] Contracts (`packages/contracts/*`)
- [ ] Shared packages (`packages/*`)
- [ ] Tooling (`tooling/*`)
- [ ] Docker / compose (`infra/docker/*`)
- [ ] Documentation (`apps/doc`, `docs/`, `AGENTS.md`)

## Standards checklist

- [ ] I read the root `AGENTS.md` and the nearest scoped `AGENTS.md`.
- [ ] Contracts are updated in `packages/contracts/<service>/`, not re-declared in a handler.
- [ ] API access is through oRPC; no new raw `fetch` / `axios` in an app.
- [ ] No new `as` / `as unknown as` / `@ts-ignore`; external data is Zod-parsed.
- [ ] Services use `static live`; no `make<X>` factory, `Ports` record or forwarding shape.
- [ ] Errors are typed (`AppError` in services, `ORPCError` / `procedure()` in controllers).
- [ ] New behaviour has a test; tests are colocated with the source.
- [ ] Docs and the nearest `AGENTS.md` are updated when a concept or path changes.

## Checks run

- [ ] `bun run lint`
- [ ] `bun run type-check`
- [ ] `bun run test`
- [ ] `bun run format:check`
- [ ] `bun run check:self-contained`
