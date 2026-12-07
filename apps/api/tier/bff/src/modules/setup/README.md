# setup — the wizard's backend, hosted by bff for now

## What moved here

Copied (not imported: bff cannot depend on `tier/bff`) from `apps/api/tier/bff/src/domains/setup`:

| Wire route                                                            | Procedure (`setupContract` in `@deployer/bff-contracts`) |
| --------------------------------------------------------------------- | -------------------------------------------------------- |
| `GET /setup/state`, `GET /setup/node-status`                          | `getState`, `getNodeStatus`                              |
| `POST /setup/probe/database`                                          | `probeDatabase`                                          |
| `POST /setup/trigger`                                                 | `triggerInitialize` (migrations + first super-admin)     |
| `GET /setup/stream` (SSE)                                             | `getInitializeStream`                                    |
| `GET /setup/post-setup/hints`, `POST /setup/post-setup/hints/dismiss` | `listPostSetupHints`, `dismissPostSetupHint`             |
| `GET /setup/post-setup/destination`                                   | `getPostSetupDestination`                                |
| `GET /setup/post-setup/verification` (+ `/stream`, SSE)               | `getPostSetupVerification(Stream)`                       |
| `GET /setup/done`                                                     | plain HTML page (`setup-done.page.ts`)                   |

`GET /setup/preflight` is NOT served: the setup app answers it locally and never forwards it.

Differences from the copy in `tier/bff`:

- `probeDatabase` uses the shared `DatabaseProbeService` instead of `pg` (this tier does not depend on `pg`).
  The failure `error` text is therefore the probe service's categorised message.
- The `api-console` destination points at `${apiOrigin}/setup/done` (bff has no `/manage/web-app` console).
- `/setup/done` is a string template, not React SSR, and links to `DASHBOARD_URL`.

## Why bff owns it for now

The orchestrator's `wizard.controller.ts` forwards these calls to `SETUP_API_URL` and, after handover, points
`setup.<host>` at `${SETUP_API_URL}/setup/done`. Provisioning needs the Drizzle schema, the migrations and the auth
stack, which only a process with the platform graph has. With the old BFF gone, bff is that process.
`BootstrapModule` (restart-path migrations + optional default admin) now lives in the orchestrator, not here.

The routes keep the **old contract** (`@deployer/bff-contracts`, a temporary workspace dependency of bff) so the
orchestrator's forwards and the wizard client stay byte-compatible. They are listed in `NON_CONTRACT_ROUTES` in
`orpc/http-surface.spec.ts`: service-to-service wire routes, not part of the dashboard contract. All procedures are
`accessPublic` (the wizard runs before any account exists); `/setup/done` is a plain public route (no session, no data).

## Cutover plan (docs/architecture/bff-migration.md)

- Phase 2: the boot pipeline (`BootstrapModule`) moves to the orchestrator.
- Phase 5: `/setup/*` and `/setup/done` move to the orchestrator / setup app. Then delete this folder, the
  `SetupModule` and `BootstrapModule` imports, the `NON_CONTRACT_ROUTES` entries, and the `@deployer/bff-contracts`
  and `@deployer/node-state` dependencies from `package.json` (JSON has no comments; this file is the note).

## Environment read

`DASHBOARD_URL` (done page), `DEPLOYER_PREFIX`, `MANAGED_TRAEFIK_HOST`, `MANAGED_TRAEFIK_HTTP_PORT`,
`MANAGED_WEB_APP_ENABLED`, `MANAGED_WEB_APP_EXTERNAL`, `DEPLOYER_BASE_HOST`, `DEPLOYER_WEB_TARGET` (hostnames and
verification), plus whatever the shared initialization and bootstrap read: `ADMIN_BOOTSTRAP`, `DEFAULT_ADMIN_EMAIL`,
`DEFAULT_ADMIN_PASSWORD`, `SETUP_DATABASE_URL`, `AUTH_SECRET`, `NODE_LOCAL_DB_PATH`, `GLOBAL_MIGRATIONS_DIR`,
`MANAGED_GLOBAL_DB_ENABLED`, `MANAGED_REDIS_ENABLED`, `MANAGED_TRAEFIK_ENABLED`.
