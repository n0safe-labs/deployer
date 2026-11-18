# Browser e2e harness (Playwright)

The six journey specs of `docs/audit-2026-10-25/roadmap/journeys-docs.md`
(`JRN-003` … `JRN-008`), plus smoke and accessibility projects.

`@playwright/test` is a root devDependency. Specs are `*.pw.ts` on purpose: the
Vitest `unit` project collects `*.spec.ts`, so a Playwright spec must not use
that suffix.

## Run

```bash
# 1. Boot the compose-managed stack and complete the wizard (one admin, platform
#    secret, scheduled tier). Writes playwright/.env.e2e.
playwright/boot-stack.sh                # add --no-build to reuse images
playwright/boot-stack.sh --down         # stop it

# 2. Install the browser once per machine
bunx playwright install chromium

# 3. Run the journeys
set -a; source playwright/.env.e2e; set +a
bunx playwright test -c apps/web/src/e2e/playwright/playwright.config.ts
```

Outside Docker, point the runner at any stack:

```bash
E2E_BASE_URL=http://web.deployer.localhost \
E2E_API_URL=http://api.deployer.localhost \
E2E_ADMIN_EMAIL=admin@deployer.localhost \
E2E_ADMIN_PASSWORD=... \
bunx playwright test -c apps/web/src/e2e/playwright/playwright.config.ts --project j6
```

Variables:

| Variable                                   | Meaning                                              | Default                 |
| ------------------------------------------ | ---------------------------------------------------- | ----------------------- |
| `E2E_BASE_URL`                             | the dashboard                                        | `http://localhost:3000` |
| `E2E_API_URL`                              | the BFF (`/openapi.json` must answer)                | `http://localhost:3005` |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD`   | the admin the wizard created                         | — (specs skip without)  |
| `E2E_HOST_ADDRESS`                         | address containers use to reach published host ports | `172.17.0.1`            |
| `E2E_DNS_SERVER`                           | enables J3's verification step (see below)           | unset                   |
| `E2E_VIEWER_EMAIL` / `E2E_VIEWER_PASSWORD` | enables J5's non-admin token check                   | unset                   |
| `E2E_SECOND_NODE`                          | enables J5's add/drain steps                         | unset                   |
| `E2E_RUN_INSTALLER=1`                      | enables J1 (clean VM/DinD only)                      | unset                   |
| `E2E_SKIP_SUPPORT=1`                       | use support services you started yourself            | unset                   |

CI grouping (`JRN-002`):

| Tier    | Projects                               |
| ------- | -------------------------------------- |
| `@pr`   | `j2`, `j3`, `j4`, `j6`, `smoke`, `web` |
| nightly | `j1`, `j5`                             |

## Support services (real, not mocks)

`playwright/support/` holds what the platform does not provide:

- `docker-compose.e2e.yml` — Gitea (`:3300`, real git host + webhooks), Mailpit
  (`:8025`), Pebble `:14000` + challenge test server (real ACME).
- `dns-server.ts` — small authoritative DNS over UDP+TCP on `:15353` with an
  HTTP control surface on `:15354`, because the verifier calls `dns.resolveTxt`
  and a test must be able to write the record.
- `webhook-sink.ts` — records deliveries so "exactly one signed payload" is
  assertable.

`fixtures/support.ts` starts them idempotently and exposes the Gitea, Mailpit,
DNS and sink helpers. Gitea repos are created and committed through Gitea's own
API, so the platform clones a real repository with a real `git clone`.

## Layout

```
playwright/boot-stack.sh                  boot + wizard + env file
playwright/support/                       support containers and host services
apps/web/src/e2e/playwright/
  playwright.config.ts                    one project per journey + smoke/web
  fixtures/api.ts                         cookie sessions, routes from /openapi.json
  fixtures/stack.ts                       URLs, admin, waits, support endpoints
  fixtures/support.ts                     Gitea/Mailpit/DNS/sink fixtures
  fixtures/platform.ts                    project/service/deploy/domain/cluster/invite/audit
  journeys/*.pw.ts                        the journeys
```

Routes are resolved from the live `/openapi.json` (method + path suffix), never
hard-coded, so a moved prefix fails with a readable list of mounted routes
instead of a bare 404.

## Not runnable here (precise reasons)

These are asserted as `test.skip(...)` with the reason inline, so the report
below is the current truth rather than a checklist of intentions.

| Journey | Step                                               | Blocked by                                                                                                                             |
| ------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| J1      | installer run, claim token, one-admin restart      | needs a clean VM/DinD; another stack owns `:80`                                                                                        |
| J2      | push deploy, PR previews, webhook signature/dedupe | `JRN-042`: the GitHub webhook needs a registered GitHub App (reachable public URL); Gitea is not a provider                            |
| J3      | TXT verification, HTTPS/ACME                       | the verifier's resolver is Docker's embedded one and the product exposes no override; cert table + lane ACME (`NET-028/029`) not wired |
| J4      | metrics history, viewer shell 403                  | `OBS-045` (no history procedure), `SEC-003`/`JRN-016` (exec is `requireAuth()` only)                                                   |
| J5      | add/drain/remove/replace a node                    | single Docker host; needs `E2E_SECOND_NODE` (VM or mesh-6 profile)                                                                     |
| J6      | production approval gate, live session revocation  | `DEPLOY-009` (no project approval setting), `AUTH-013` (no session revocation)                                                         |

## Rules (from JRN-001)

- Select by role or label (`getByRole`, `getByLabel`), not CSS classes.
- `trace: on-first-retry`, `video: retain-on-failure`, screenshot on failure.
- One stack per run, one worker: journeys mutate shared state.
- No real GitHub, Cloudflare or Let's Encrypt in CI.
- A spec never edits the product to pass: it asserts the acceptance criterion and
  reports the defect.
