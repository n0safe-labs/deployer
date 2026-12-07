# AGENTS.md — apps/setup (Next.js)

Follow the root `AGENTS.md` first. This file adds what is specific to the first-run setup app.

## What this app is

The wizard's **presentation and proxy**, and nothing else:

1. render the wizard (`src/app/page.tsx` → `components/setup/setup-app.tsx`),
2. forward `/setup/*` byte-for-byte to the orchestrator (`ORCHESTRATOR_URL`),
3. forward `/api/auth/*` to the full API (`SETUP_API_URL`) on the setup origin, so the sign-in cookie is
   written for the host the operator is already on,
4. enforce the one-time operator claim at the edge (`src/proxy.ts`),
5. ask the gate at boot and exit 0 when it says this node is configured (`src/instrumentation.ts`).

It replaces the old Nest + SSR + Vite setup app. The gate, the phase, the stream, the cluster, the handover and
the withdrawal all live in the orchestrator (`docs/architecture/14-orchestrator.md`). If a change here needs
to know a phase, it belongs there.

## What it must never do

| Must not                                                         | Why                                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------- |
| hold the Docker socket                                           | cluster and tier are the orchestrator's               |
| mount `node_config` / any SQLite volume                          | setup has no state and no schema                      |
| write ingress files or mount the Traefik config volume           | the orchestrator owns both ingress files and the swap |
| mount node-agent volumes or start the agent                      | the agent is the orchestrator's to own                |
| read phases, persist choices, decide `setup_done`                | decisions live in the orchestrator                    |
| read image tags (`DEPLOYER_*_IMAGE`, `NODE_AGENT_IMAGE`)         | it schedules nothing                                  |
| run migrations, provision a database, or serve authed API routes | those belong to `apps/api`                            |

If a feature seems to need one of these, it belongs in the orchestrator, not here. Say so instead of widening
this app's permissions. Also: never make the gate depend on the API (the API starts behind the gate), and never
add a product feature here (no auth, no projects, no deployments).

## Rules of the code

- **Env**: six keys, parsed by `src/lib/env.ts` and nothing else reads `process.env` (`ORCHESTRATOR_URL`,
  `SETUP_API_URL`, `SETUP_CLAIM_TOKEN`, `SETUP_PORT`, `NODE_ENV`, `DEPLOYER_PREFIX`). A new key needs a schema
  entry and a spec.
- **The proxies are pipes.** `src/lib/server/forward.ts` must not learn the shape of a `/setup/*` call. They are
  Route Handlers, not `rewrites()`, because a rewrite cannot answer 503, inject the claim header or observe the
  trigger's status. Keep streaming (no buffering, no `await response.text()`).
- **The claim guard lists mutations.** A new mutating procedure must be added to `CLAIMED_PATHS` in
  `src/lib/server/claim.ts` in the same change (and its spec).
- **Pure logic is tested.** The wizard machine, validation, surface, draft, tasks, verification, SSE parser,
  claim decision, forward headers and env contract have specs next to them. Components are verified in the
  browser at 1440 and 375 wide, light and dark, keyboard only.
- **UI**: only `@deployer/ui/dashboard` and the tokens in `globals.css`. Sentence case, no uppercase eyebrows,
  orange only for work in flight, status is a word plus a shape. Never show progress the stream did not report.
- **Secrets**: the admin password, database password, join token and claim never reach `sessionStorage`
  (`src/lib/setup/draft.ts` redacts, `draft.spec.ts` pins it).
- `@deployer/bff-contracts` is imported for `setupAppContract` only, in `src/lib/setup/orpc.ts`. It is deleted
  at cutover: that file is the one place to repoint.

## Workflows

- Dev: `bun --bun run dev` (port `SETUP_PORT`, default 3016)
- Type-check: `bun run type-check`
- Test: `bun run test`
- Build: `bun run build`
