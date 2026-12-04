# AGENTS.md — apps/mcp (MCP server)

Read the root `AGENTS.md` first, then
[`docs/architecture/30-mcp-server.md`](../../docs/architecture/30-mcp-server.md).

## What this app is

A stdio MCP server that is a **client of the BFF**. It exposes read-only
projects, services, deployments/releases, logs, fleet nodes, domains, platform
health and its own version, plus three plan-gated deployment writes:
`deployments.trigger`, `deployments.rollback` and `deployments.scale`. It is not
a service and has no database or Docker access.

## Rules

- **Reads stay read-only.** Do not add create/update/delete/cancel/retry/promote/
  exec tools. The read tools' only upstream verb is an authenticated `GET`.
- **Writes are two-phase.** A write tool without `approve` must only read target
  facts and return a plan: a summary, the exact BFF procedure/body and a stable
  `planHash`. A write may happen only when `approve: true` and the same, live
  `planHash` are supplied. Plans are in-memory, single-use and short-lived.
- **No approval bypass.** The BFF and the owning service remain the authority for
  project access, environment rules and production approval. If the runtime parks
  a release, report `awaiting_approval`; never try to auto-approve it. Do not add
  approve/reject tools without a per-human approval story; decisions stay in the
  dashboard.
- **BFF only.** Add routes through the BFF contract first. Never call a service
  directly, read a database or use a Docker socket from this app.
- **No browser session.** The credential is `DEPLOYER_API_TOKEN`; there is no
  cookie jar, device flow or session refresh here.
- **The token never leaves the process.** Do not put it (or an upstream
  `Authorization`/`x-api-key` header) in a tool result, error, log or version
  report. Plan target facts are limited to ids, names, image, environment and
  action facts.
- **Validate before fetching.** Every tool has a JSON Schema and every argument
  is checked before a URL is built. Path segments are encoded.
- **Keep the tests offline.** A fake `fetch` plays the BFF; the suite must not
  need a live stack.
- **BFF naming is allowed to differ.** A deployment is a "release" on the BFF;
  map to the real route and say so in the description rather than inventing an
  endpoint.
