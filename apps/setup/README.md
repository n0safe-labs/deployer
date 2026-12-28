# @deployer/setup

First-run setup for a Deployer node, rebuilt on Next.js 16 and the dashboard design system
(`@deployer/ui/dashboard`). It replaces `apps/setup` (Nest + SSR + Vite) with the same flow and the same
guarantees, redesigned: one calm column, a visible step rail in plain words, real host checks, and an install
view that shows only what the stream reports.

Read `AGENTS.md` for what it must never do. In short: it presents, proxies and asks the gate. It holds no state.

## The flow

```
host checks ──▶ wizard ──▶ install ──▶ "does the platform answer?" ──▶ dashboard
 (blocked?)      Start        live steps    API + dashboard, from the
                 local: Cluster, Database,   platform AND this browser
                        Dashboard, Admin,
                        Review
                 remote: Token, Role, Review
```

- **Start → Review** is the pure reducer in `src/lib/setup/machine.ts`. It refuses to advance past a step with
  missing data; the buttons read the same `stepProblem`. Answers (never secrets) are kept in `sessionStorage`
  and restored after a reload.
- **Host checks** are `getPreflight`, rendered as it answers: failed first, "Not checked" is never upgraded to
  a pass, and a failed required check keeps setup closed.
- **Install** subscribes to `/setup/stream` (SSE) with its own reader (`use-setup-stream.ts`): a silent socket
  is dropped after 10 s, a drop reconnects and says so, a replay is de-duplicated, a clean end before the run is
  finished counts as a drop. A failed run offers "Retry the failed step" (`retryHandover`).
- **Handover**: the ingress is replaced at the end, so "done" is not enough. The last two steps check that the
  API and the dashboard answer through the new ingress (platform side) and from this browser. If they do not
  within 90 s: Check again, or Continue anyway.
- **Already configured**: the done screen shows pending next steps (hints) and sends the operator to the
  dashboard.

## Routes and why they are Route Handlers

| Path          | Handler                               | Upstream                      |
| ------------- | ------------------------------------- | ----------------------------- |
| `/`           | `src/app/page.tsx`                    | none (the wizard)             |
| `/setup/*`    | `src/app/setup/[[...path]]/route.ts`  | `ORCHESTRATOR_URL`, same path |
| `/api/auth/*` | `src/app/api/auth/[...path]/route.ts` | `SETUP_API_URL`, same path    |
| everything    | `src/proxy.ts` (the claim guard)      | none                          |

Both proxies share `src/lib/server/forward.ts`. They are **not** `next.config` rewrites, because the old
proxies did four things a rewrite cannot:

1. answer **503** with a message when the upstream is not up yet (a rewrite answers 500),
2. **inject `x-setup-claim`** from the claim cookie (the orchestrator only reads the header),
3. **observe `/setup/trigger`'s status** to retire the claim link,
4. be certain about **streaming** (no buffering; the browser's disconnect cancels the upstream read) and about
   **every `Set-Cookie`** surviving.

The upstream sees its own `Host` (`fetch` sets it), `Origin` and `Cookie` go through unchanged, and request and
response bodies are streams.

## The claim

`SETUP_CLAIM_TOKEN` is the one-time operator claim (SETUP-003): an edge guard, not app auth. It is read from
the env, or minted in memory when unset. The boot log never prints the raw token: it prints the masked
`🔑 Claim URL: http://setup.<prefix>.deployer.localhost/?claim=<redacted>` plus the source
(`generated for this process` or `supplied via SETUP_CLAIM_TOKEN`) and a short non-reversible sha256
fingerprint. An empty/missing token mints an ephemeral in-memory token that is not logged, so the claim URL is
not redeemable until `SETUP_CLAIM_TOKEN` is configured; the boot log warns about this.

Recover the configured token from the deployment `.env` (run from the repo root), the installer output, or the
dev compose default (via the env var path, not by copying into production):

```bash
grep '^SETUP_CLAIM_TOKEN=' .env
grep -n 'SETUP_CLAIM_TOKEN' infra/docker/compose/common/setup/docker-compose.config.dev.yml
```

The deterministic dev-compose default is a dev-only placeholder shared with the orchestrator for local parity
(`infra/docker/compose/common/setup/docker-compose.config.dev.yml`): production refuses it, and a non-production
boot with a supplied token logs a dev-only warning without the token value.

- `/?claim=<token>` is exchanged **once** for the HttpOnly, SameSite=Strict cookie `deployer_setup_claim`, then
  redirected (relative `Location`) to the same URL without the token. A replay answers 410.
- `/setup/trigger`, `/setup/probe*`, `/setup/mesh*`, `/setup/post-setup/hints/dismiss` need the cookie or the
  `x-setup-claim` header (401 otherwise). Reads stay anonymous.
- A successful trigger retires the link (410); the cookie keeps working for retries. The claim expires 24 h
  after the process issued it (410).
- The browser client keeps the old `sessionStorage` + header flow for a link that reaches the page with
  `?claim=` still on it (`src/lib/setup/claim.ts`).

Pure decisions: `src/lib/server/claim.ts`. Process state: `claim-runtime.ts` (on `globalThis`, because Next
bundles `instrumentation.ts`, `proxy.ts` and the route handlers separately).

## The gate

`src/instrumentation.ts` runs once per server start (Node runtime only, not during `next build`):
validates the env, then `waitForGate({ baseUrl: ORCHESTRATOR_URL, service: 'setup' })`. A refusal with
`already-configured` logs and **exits 0** (compose restarts on failure only, so it stays stopped); any other
failure is thrown.

## Environment

| Variable            | Required | Meaning                                                                        |
| ------------------- | -------- | ------------------------------------------------------------------------------ |
| `ORCHESTRATOR_URL`  | yes      | where `/setup/*` is forwarded and the gate is asked                            |
| `SETUP_API_URL`     | yes      | the full API that `/api/auth/*` reaches                                        |
| `SETUP_CLAIM_TOKEN` | no       | the claim (at least 16 characters); empty means mint one and log a masked claim URL; dev placeholder rejected in production |
| `SETUP_PORT`        | no       | port for `next dev` / `next start` (default 3016)                              |
| `NODE_ENV`          | yes      | `development`, `production` or `test` (Next sets it)                           |
| `DEPLOYER_PREFIX`   | no       | only shapes the host in the logged claim URL                                   |

`NEXT_ALLOWED_DEV_ORIGINS` is read by `next.config.ts` (dev only), as in the dashboard.

## Temporary dependency

`@deployer/bff-contracts` is used for `setupAppContract` (and its `SetupPreflightReport` type), exactly as
`apps/setup` did. It is deleted at cutover: repoint `src/lib/setup/orpc.ts` and the type import in
`src/components/setup/preflight.tsx` to the replacement contract. `@deployer/contracts-entities` is used for
types only.

## Layout

```
src/
  instrumentation.ts   env + gate, once per start
  proxy.ts             the claim guard
  app/                 layout, page, error, the two proxy route handlers
  components/
    shell/             frame, theme toggle
    setup/             setup-app (the flow), wizard, steps, preflight, running-screen, status-screens, mesh-panel
  lib/
    env.ts             the environment contract
    server/            claim, claim-runtime, forward, boot (Node only)
    setup/             machine, validation, surface, draft, tasks, verification, sse, hooks, orpc, ...
```

## Tests

`bun run test` runs the pure modules: wizard machine, validation, surface, draft redaction, tasks,
verification, SSE parser, redirect target, claim decision, forward headers, env contract. Components have no
unit tests; verify them in the browser at 1440 and 375 wide, light and dark, keyboard only.
