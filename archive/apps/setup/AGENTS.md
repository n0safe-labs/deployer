# AGENTS.md — apps/setup (NestJS)

Follow the root `AGENTS.md` first. This file adds setup-app-specific guidance.

## What this app is

The wizard's **presentation and proxy**, and nothing else:

1. render the wizard (React views, SSR, static assets),
2. forward `/setup/*` byte-for-byte to the orchestrator,
3. forward `/api/auth/*` to the full API, on the setup origin, so the sign-in
   cookie is written for the host the operator is already on,
4. ask the gate at boot, and exit 0 when it says this node is configured.

It is NOT "the API in a special mode", and it is no longer the wizard's server
either. The gate, the phase, the stream, the setup state, the cluster, the
handover and the withdrawal all live in `apps/api/tier/orchestrator`
(`docs/architecture/14-orchestrator.md`). If a change here needs to know a
phase, it belongs there.

## The gate — how this app is withdrawn

Setup is a long-running compose service in every profile, but it is only meant
to SERVE until the node is configured. That is the gate's job, not a timer's:

```text
setup starts ──▶ waitForGate({ service: 'setup' })
                   ├─ released (collecting…launching) → serve the wizard
                   └─ refused  (ready…, code `already-configured`)
                          → log, return from bootstrap, exit 0
```

- The orchestrator withdraws `setup` from phase `ready` on
  (`GateDecision.code === 'already-configured'`), so a configured node must not
  re-serve a wizard.
- `GateTimeoutError.alreadyConfigured` is the ONLY refusal this app treats as
  terminal. Any other failure is a fault and is rethrown.
- The compose restart policy is `on-failure`, so the exit-0 case stays stopped.
  `unless-stopped` would restart a successful withdrawal forever.
- `GET /setup/health` is NOT implemented here; it is proxied to the
  orchestrator's health surface and is what compose probes. Setup's health is
  therefore the orchestrator's answer, which is the point: one source.

**Never make the gate depend on the API.** The API starts behind the gate, so a
gate that waited for the API would be a cycle.

## What it must never do

These are the boundaries the move made physical. A compose profile that gave any
of them back would let this app drift into doing the work again.

| Must not                                                         | Why                                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------- |
| hold the Docker socket                                           | cluster and tier are the orchestrator's               |
| mount `node_config` / any SQLite volume                          | setup has no state and no schema                      |
| write ingress files or mount the Traefik config volume           | the orchestrator owns both ingress files and the swap |
| mount node-agent volumes or start the agent                      | the agent is the orchestrator's to own                |
| read phases, persist choices, decide `setup_done`                | decisions live in the orchestrator                    |
| read image tags (`DEPLOYER_*_IMAGE`, `NODE_AGENT_IMAGE`)         | it schedules nothing                                  |
| run migrations, provision a database, or serve authed API routes | those belong to `apps/api`                            |

If a feature seems to need one of these, it belongs in the orchestrator, not
here. Say so instead of widening this app's permissions.

## The environment contract is five keys

`setupEnvSchema` (`src/config/env/env.schema.ts`) is the whole contract. The four
routing keys are REQUIRED — a missing value fails at boot instead of serving a UI
that cannot reach its backend. `SETUP_CLAIM_TOKEN` is optional BY DESIGN (empty
means "mint one and log the claim URL"), so a dev boot still works:

| Key                 | Used for                                                            |
| ------------------- | ------------------------------------------------------------------- |
| `NODE_ENV`          | Nest's `snapshot` option, logger level                              |
| `APP_PORT`          | the port this process binds                                         |
| `ORCHESTRATOR_URL`  | where `/setup/*` is forwarded                                       |
| `SETUP_API_URL`     | where `/api/auth/*` is forwarded                                    |
| `SETUP_CLAIM_TOKEN` | the one-time operator claim (SETUP-003); minted + logged when empty |

`SETUP_CLAIM_TOKEN` is an EDGE guard, not app auth: no user, no session, no
database. `src/middleware/setup-claim.ts` compares the value against the
`?claim=` link / `x-setup-claim` header / `deployer_setup_claim` cookie before
forwarding `trigger`, `probe`, `mesh` and hint dismissal. It does not learn the
shape of a `/setup/*` call — it lets the request through unchanged.

Everything else (`SETUP_MODE`, `MANAGED_*`, `NODE_LOCAL_DB_*`, `AUTH_SECRET`,
image tags) belongs to the orchestrator's `apiEnvSchema`. Never read a key from
`process.env` that is not in this schema, except `DEPLOYER_PREFIX`, which only
shapes the startup log line.

## The two proxies are pipes, not routers

| Proxy                                         | Path          | Why it looks like this                                                                                                                                      |
| --------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SessionProxyModule` (`@Controller('setup')`) | `/setup/*`    | wildcard proxy so the contract can grow without a second, drifting list here; the response is PIPED because `/setup/stream` is SSE and must not be buffered |
| `createSetupAuthProxy`                        | `/api/auth/*` | mounted on the Express instance BEFORE Nest's router; streams headers verbatim so every `Set-Cookie` survives                                               |

Both re-send `req.body` from the parsed object (Express has already consumed the
stream) and delete the stale `content-length`. Both answer 503 when the upstream
is unreachable — an expected state while the platform boots, not a fault.

Keep the proxy behaviour opaque. It must not learn the shape of a `/setup/*`
call; that is what keeps the UI working when the orchestrator's contract grows.

## Scope Rules

- Read this file before changing any code in `apps/setup/`.
- **Never add a product feature here.** No auth, no project/docker/deployment
  surfaces, no global Postgres, no onboarding logic.
- The app has ONE page (`src/views/pages/setup.tsx`) and the adapters under
  `src/views/setup-adapters/`. Adding a route means a new controller in
  `src/modules/`, not a new feature.
- Keep `/api/auth/*` working: it is the operator's final step, and it must stay
  on the setup origin so the session cookie survives the handover.

## Workflows

- Dev (compose-managed API): `bun --bun run setup`
- Type-check: `bun --bun run setup -- type-check`
- Test: `bun --bun run setup -- test:unit`
- Build (transpiles + runs the graph check): `bun --bun run setup -- compile`

## Boundaries

- **No business logic in packages.** `@deployer/nest-*` exports mechanisms
  (`forRoot`-configured primitives, storage, network probing). The DECISIONS live
  in the orchestrator.
- **No env var may be assumed from another app.** This app has its own
  `setupEnvSchema`; if a value is needed by both, each app declares it.
- **The UI is pre-auth and public.** It publishes no host port and is reached
  only through the ingress, for the same reason.

## References

- Orchestrator (owns everything this app forwards to):
  `docs/architecture/14-orchestrator.md`.
- Configurator split (why the UI and the orchestrator are separate):
  `docs/architecture/15-configurator.md`.
- Platform service model: `apps/api/AGENTS.md`.
