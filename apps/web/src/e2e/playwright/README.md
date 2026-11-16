# Browser e2e harness (Playwright)

Skeleton for the six journey specs in
`docs/audit-2026-10-25/roadmap/journeys-docs.md` (`JRN-001` … `JRN-008`).

Status: **scaffolded, not runnable in this checkout.** `@playwright/test` is not
a declared dependency, and adding it needs `apps/web/package.json` +
`bun.lock` edits (out of scope for this change set). The config loads without it
and every spec skips when no stack is configured.

## Enable

```bash
# 1. Add the runner (edits package.json + bun.lock — see DEC-JRN-8 for location)
bun add -d @playwright/test --filter @deployer/web
bun add -d @axe-core/playwright --filter @deployer/web   # optional: axe checks

# 2. Download Chromium once per machine/CI image
bunx playwright install --with-deps chromium

# 3. Point the harness at a running stack and run
E2E_BASE_URL=http://localhost:3000 \
  bunx playwright test -c src/e2e/playwright/playwright.config.ts
```

When the runner is installed, TypeScript reports the `@ts-expect-error`
directives in the specs as unused. Delete them in the same commit.

CI grouping (`JRN-002`):

| Tier    | Projects                                |
| ------- | --------------------------------------- |
| `@pr`   | `j2`, `j3`, `j4`, `j6`, `web`           |
| nightly | `j1`, `j5`                              |

## Layout

```
src/e2e/playwright/
  playwright.config.ts      one project per journey + smoke/web
  fixtures/stack.ts         stack URL, health wait, support-service endpoints
  journeys/smoke.pw.ts      harness + app smoke (@smoke @pr)
  journeys/a11y-responsive.pw.ts  axe + 375 px checks (@web @pr, WEB-124)
```

Specs are `*.pw.ts` on purpose: the Vitest `unit` project collects `*.spec.ts`,
so a Playwright spec must not use that suffix.

## Rules (from JRN-001)

- Select by role or label (`getByRole`, `getByLabel`), not CSS classes.
- `trace: on-first-retry`, `video: retain-on-failure`, screenshot on failure —
  configured once in `playwright.config.ts`.
- Each journey asserts its own time budget as a test (J1 <= 5 min total).
- One stack per run, one worker: journeys mutate shared state.
- No real GitHub, Cloudflare or Let's Encrypt in CI.

## Blocked work

| Fixture / journey | Needs |
| --- | --- |
| `stack` (booting + setup through the API) | `OPS-006` installer, published images (`OPS-004`), claim token (`SETUP-003`) |
| J1 `first-run.pw.ts` | the installer; clean VM or DinD |
| J2 `deploy-and-ship.pw.ts` | Gitea fixture, webhook HMAC fix, real rollback/previews/env encryption |
| J3 `custom-domain.pw.ts` | Pebble + challenge server, scriptable DNS, `mock-cloudflare`, domain verify authz |
| J4 `debug-failing-service.pw.ts` | real logs, status model, webhook sink, 6-node mesh compose |
| J5 `node-lifecycle.pw.ts` | Add-node dialog, drain/remove contracts, `mesh-6` compose |
| J6 `team-collaboration.pw.ts` | invites + mail transport (Mailpit), membership scoping, approvals |
| Support compose | `gitea`, `pebble` + challenge server, DNS, `mailpit`, `mock-cloudflare`, `webhook-sink` — not in the repo yet |

Each spec file must list its hard blockers in its header comment before it moves
from `test.fixme`/skip to a required check (`JRN-009`).

## Verified in this checkout

- `apps/web/src/e2e/a11y.e2e.spec.ts` (Vitest) runs against the built server and
  covers the static a11y rules that need no browser; the axe/375 px checks above
  are the browser-tier equivalents.
- The remaining journey specs need the fixtures in the table — they cannot run
  here.
