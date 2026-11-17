# C7 — setup claim token + preflight

Wave 2 contract C7. Adds the claim gate to the setup mutations and a typed
welcome-screen preflight, both served by the orchestrator (setup host) and the
BFF (for the web `/setup` preflight UI).

## What changed

**Contract** (`packages/contracts/bff/modules/setup/`)
- `preflight.schema.ts` (new): `setupPreflightCheckSchema`, `setupPreflightReportSchema`, `SETUP_CLAIM_HEADER`.
- `index.ts` / `app.contract.ts`: `getPreflight` on both `setupContract` (BFF) and `setupAppContract` (setup host). Export of the new schemas.

**Setup service** (`apps/api/shared/src/core/modules/setup/`, owned as "the setup service under apps/api")
- `setup-claim.ts`: `deriveSetupClaimToken` (HMAC-SHA256 of `AUTH_SECRET` over `deployer/setup-claim/v1`, 32 hex), `verifySetupClaim` (constant time), `setupClaimFromRequest`.
- `setup-claim.service.ts`: `SetupClaimService` (class + `static live`); refuses with `SetupClaimRefused` (403).
- `setup-preflight.ts`: pure `runSetupPreflight` / `setupPreflightProbeFrom` / `readSetupHostFacts`. Docker ≥ 24, required ports (from other containers' published ports), WireGuard (`/sys/module/wireguard`), RAM (`/proc/meminfo`), disk (`statfs` on the node data volume), already-installed (`node_config`). Unobservable facts are `skipped` with the reason, never `ok`.
- `setup.errors.ts`: `SetupClaimRefused` (`forbidden`).

**BFF** (`apps/api/tier/bff/src/domains/setup/`)
- `services/setup-preflight.service.ts` (new): runs the shared judgement over `DockerEngine`, `NodeConfigRepository`, `EnvService` (constructor-injected; no socket → the docker row is `skipped`, not `failed`).
- `controllers/setup.controller.ts`: `getPreflight` (claim required, no 409); `SetupClaimService.assert` on `triggerInitialize` and `probeDatabase` (before `assertSetupMutable`, so a configured node still 409s).
- `setup.module.ts`: provides/exports both new services (factory + `inject`).

**Orchestrator** (`apps/api/tier/orchestrator/src/modules/setup-cluster|setup-wizard/`)
- `services/setup-preflight.service.ts` (new) + provider/export in `cluster.module.ts` (uses `LocalNodeConfig`, not the agent-first repo).
- `wizard.controller.ts`: `getPreflight`; one `assertSetupOpen(request)` on trigger, `probeDatabase`, `joinMesh`, `issueMeshToken` — 403 without the claim, 409 when configured. `getPreflight` needs the claim but not the 409 (a configured node must still show its `already-installed` row). `getState`/`getNodeStatus` stay open.

**Web** (`apps/web/src/domains/setup/`, `apps/web/src/app/setup/`)
- `claim.ts`: `?claim=` → `sessionStorage` (`deployer.setup.claim`), header context for calls.
- `endpoints.ts` / `hooks.ts`: `getPreflight`, `useSetupPreflight`; claim header attached to preflight + trigger + DB probe.
- `app/setup/page.tsx`, `_component/SetupWelcome.tsx`, `_component/PreflightList.tsx`, `route.info.ts` (`claim` search param), test mock updated. The preflight is fetched client-side (the stored claim is invisible to SSR); the wizard renders only when `report.ready`; a failed read says "could not check", never a pass.

**Installer** (`scripts/install.sh`, outside the listed paths but required by C7)
- `setup_claim_token()` (openssl HMAC) and the printed URL now carries `?claim=…`.

## Coordinator must do

1. Wire the setup app's own views (`apps/setup/src/views/**`) to send `x-setup-claim` from `?claim=` if those views are kept — the header is the gate in dev-supervised/prod where `AUTH_SECRET` is set.
2. `dr:build` for the `apps/web` route (`route.info.ts` gained `claim`); run `bun check`/`build:types` (no builds were run here).
3. `scripts/install.sh` now requires `openssl` to print the claim (it dies with the reason when absent); `AUTH_SECRET` must exist in `.env` (the installer already appends it).
4. Decide whether `getPreflight` stays on the BFF once the duplicate web `/setup` is deleted (proposal 48 S-10).

## Not done / limits

- Claim token is derived from `AUTH_SECRET` (no rotation, no extra env key). Upgrade path: dedicated `SETUP_CLAIM_TOKEN` env when per-run rotation is wanted.
- Port conflicts are only those published by Docker containers (host processes are invisible to the orchestrator container); the detail says so and the fix names `ss -ltnup`.
