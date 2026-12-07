# 05 — Hosted Setup UI

| Field  | Value                                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agent  | 05                                                                                                                                               |
| Scope  | The hosted setup presentation, its transport abstraction, versioned artifacts, the local fallback, and what `apps/setup` becomes                 |
| Status | `draft`                                                                                                                                          |
| Date   | 2026-12-03                                                                                                                                       |
| Inputs | `00-shared-brief.md`, `02-cli-onboarding.md`, `03-configurator-protocol.md`, `15-configurator.md`, current `apps/setup` and compose/builder code |
| Output | This report only. No code, test, manifest, Dockerfile or compose edits were made; no builds or test suites were run.                             |

Line references are from the working tree inspected on 2026-12-03. The tree had
uncommitted changes in unrelated areas; re-check line numbers before editing.

---

## 1. Executive summary

- **Decision: the hosted UI is a Vite/React static artifact, not a Next server and
  not a Next `output: 'export'`.** The server-side pieces of today's `apps/setup`
  (claim edge, `/setup/*` proxy, `/api/auth/*` proxy, boot gate) are local-mode
  concerns and stay in `apps/setup` as a local host/shim; they are not in the
  hosted bundle.
- **One artifact, two hosts.** The same immutable build is published to object
  storage/CDN for hosted sessions and baked into the local `setup` image. Local
  and hosted run the same React code; only the runtime config and the oRPC link
  differ.
- **The wire is oRPC, not a bespoke frame protocol.** The inner
  `setupSessionContract` is built with `@deployer/orpc-utils` (`standard`,
  `eventIterator`, `standardDomainErrorContracts`); the hosted relay exposes the
  outer `setupRelayContract` (`session.command` envelopes + sealed
  `session.events`). The inner payload is AEAD ciphertext to the relay.
- **The UI's `Channel` is a UI-side port over the inner contract**, not a JSON
  frame format. Adapters are oRPC link factories: hosted outer envelope over
  HTTP+SSE, local inner contract over the CLI `3010` bridge, optional local relay
  (outer), and the legacy `/setup/*` adapter used during migration.
- **Versioning never collapses.** Deployment/build version (semver), UI version
  (`<major>-<revision>`, e.g. `34-1`) and protocol version stay separate. The UI
  artifact is immutable at a version path; the CLI pins the UI version it needs;
  the relay rejects an unsupported protocol/UI pair; nothing falls back to
  "latest".
- **Hosted claim is session pairing, not `SETUP_CLAIM_TOKEN`.** The CLI generates
  the 256-bit claim/pair secret, prints it in the URL fragment, and sends only a
  commitment/public key/nonces to the relay. The relay never issues or learns the
  claim; it may set an HttpOnly `__Host-` routing cookie, not a setup-origin
  credential. There is no `/api/auth/*` proxy in the hosted model.
- **Hosted final sign-in is a hand-off, not an auth proxy.** A hosted UI on
  `setup.<vendor-domain>` cannot set a session cookie for the operator's
  `app.<customer-domain>`. The final screen opens the platform and the operator
  signs in there; the local mode keeps the same-origin `/api/auth/*` proxy and
  auto sign-in.
- **The existing compose stack and setup Dockerfiles keep working unchanged.**
  The `setup` service name, aliases, port `3016`, healthcheck `/setup/health`,
  image tag, build context and `Dockerfile.setup.prod` command stay as they are.
  The UI build is emitted by `apps/setup`'s own build into `apps/setup/public/ui/
<version>/`; the same production image serves it locally.
- **`apps/setup` is not deleted at cutover.** It becomes the local artifact host
  and legacy proxy shim. `packages/ui/src/components/setup/**` (a second, stale
  wizard that the current app no longer imports) and the custom SSE parser go
  away; the Next wizard pages and claim/proxy code are removed from the hosted
  artifact and eventually reduced to the local shim.
- **Two conflicts are resolved in §15:** the relay is an oRPC peer on the outer
  `setupRelayContract`, not an opaque frame router (docs 03/15), and the inner
  `setupSessionContract` is ciphertext to it; the session API is the
  orchestrator's existing `3100` router, not a separate CLI `3010` API. The
  `3010` listener is the local browser's pass-through; the CLI never owns the
  setup run.

---

## 2. Current state

### 2.1 What exists today

`apps/setup` is a Next.js 16 application whose stated job is presentation plus a
pass-through proxy:

| Piece                       | File                                                                                                                                                                | What it does                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Wizard page                 | `apps/setup/src/app/page.tsx:10-15`                                                                                                                                 | Renders `SetupShell` + `SetupApp`; `dynamic = 'force-dynamic'`.                                                   |
| Claim edge                  | `apps/setup/src/proxy.ts:24-76`                                                                                                                                     | Exchanges `?claim=` for an HttpOnly cookie, refuses unclaimed mutating paths, passes reads.                       |
| `/setup/*` proxy            | `apps/setup/src/app/setup/[[...path]]/route.ts:22-45`                                                                                                               | Forwards every method byte-for-byte to `ORCHESTRATOR_URL`, injects the claim header, observes `/setup/trigger`.   |
| `/api/auth/*` proxy         | `apps/setup/src/app/api/auth/[...path]/route.ts:22-39`                                                                                                              | Forwards sign-in to `SETUP_API_URL` on the setup origin so the cookie is written for the host the operator is on. |
| Forwarding pipe             | `apps/setup/src/lib/server/forward.ts:115-150`                                                                                                                      | Streams request/response, preserves every `Set-Cookie`, answers 503 when upstream is down.                        |
| Claim decisions             | `apps/setup/src/lib/server/claim.ts:46-57`, `:152-220`                                                                                                              | Pure `decideClaim`; `CLAIMED_PATHS` is a short explicit mutation list.                                            |
| Claim runtime               | `apps/setup/src/lib/server/claim-runtime.ts:32-53`                                                                                                                  | Reads `SETUP_CLAIM_TOKEN` or mints a random one at boot.                                                          |
| Boot gate                   | `apps/setup/src/lib/server/boot.ts:21-58`                                                                                                                           | Validates env, calls `waitForGate({ service: 'setup' })`, exits `0` when the gate says `already-configured`.      |
| Instrumentation             | `apps/setup/src/instrumentation.ts:7-14`                                                                                                                            | Calls `bootSetup()` once per server start, Node runtime only.                                                     |
| Env contract                | `apps/setup/src/lib/env.ts:26-52`                                                                                                                                   | Six keys: `ORCHESTRATOR_URL`, `SETUP_API_URL`, `SETUP_CLAIM_TOKEN`, `SETUP_PORT`, `NODE_ENV`, `DEPLOYER_PREFIX`.  |
| oRPC client                 | `apps/setup/src/lib/setup/orpc.ts:22-63`                                                                                                                            | `OpenAPILink` to same-origin `/setup/*`, `SetupClaimLinkPlugin`, 20 s deadline.                                   |
| Stream                      | `apps/setup/src/lib/setup/use-setup-stream.ts:99-243`, `sse.ts:26-147`                                                                                              | Hand-written SSE parser, 10 s inactivity watchdog, reconnect loop, dedupe by full frame.                          |
| Phase reading               | `apps/setup/src/lib/setup/hooks.ts:88-112`, `surface.ts:53-63`, `:108-127`                                                                                          | Polls `/setup/health`, parses Terminus body, derives `loading/wizard/running/done`.                               |
| Wizard                      | `apps/setup/src/components/setup/wizard.tsx:57-84`, `:139-158`                                                                                                      | Pure reducer, step rail, review, trigger payload.                                                                 |
| Steps                       | `apps/setup/src/components/setup/steps.tsx:49-97` (start), `:177-215` (server), `:226-367` (database), `:391-496` (account), `:498-566` (join), `:636-688` (review) | Local/remote paths, managed/existing DB, admin account, join token, review plan.                                  |
| Running screen              | `apps/setup/src/components/setup/running-screen.tsx:76-241`                                                                                                         | Steps, progress, logs, failure recovery, final verification.                                                      |
| Final sign-in               | `apps/setup/src/components/setup/running-screen.tsx:394-423`, `lib/setup/auth.ts:15-29`                                                                             | `POST /api/auth` on the setup origin, then dashboard redirect.                                                    |
| Draft redaction             | `apps/setup/src/lib/setup/draft.ts:13-133`                                                                                                                          | Persists non-secret draft in `sessionStorage`; never passwords/tokens/claim.                                      |
| Task fold                   | `apps/setup/src/lib/setup/tasks.ts:119-199`, `:220-226`                                                                                                             | Folds `step_detail/snapshot/log/completed/error` into tasks; terminal only when all announced steps finish.       |
| Final verification          | `apps/setup/src/lib/setup/verification.ts:170-205`                                                                                                                  | Server-routed verdict + browser `no-cors` probe, 90 s deadline.                                                   |
| Legacy contract             | `packages/contracts/bff/modules/setup/app.contract.ts:161-381`                                                                                                      | `setupAppContract`: `/setup/state`, `/preflight`, `/trigger`, `/stream`, `/post-setup/*`, `/handover/retry`.      |
| Legacy wizard in UI package | `packages/ui/src/components/setup/**`, `packages/ui/src/index.ts:1`                                                                                                 | A second, older wizard (`SetupWizard`); the current app does not import it.                                       |
| Configurator protocol       | `packages/configurator-protocol/src/channel.ts:4-9`, `commands.ts`, `events.ts`, `version.ts:1`                                                                     | A custom `Channel` (`AsyncIterable` commands, `send` events), commands/events, `PROTOCOL_VERSION = 1`.            |

Compose and packaging:

- `infra/docker/compose/common/setup/docker-compose.config.prod.yml:14-56`:
  `setup` service, build context, `Dockerfile.setup.prod`, `ORCHESTRATOR_URL`,
  `SETUP_API_URL`, `SETUP_CLAIM_TOKEN`, healthcheck `/setup/health`, no published
  ports.
- `infra/docker/compose/common/setup/docker-compose.config.dev.yml:11-62`: dev
  variant of the same service, `SETUP_PORT=3016`, `develop.watch`, healthcheck.
- `infra/docker/compose/docker-compose.prod.yml:349-372`: `setup-prod` extends the
  common prod config, depends on `svc-orchestrator`, aliases `setup`.
- `infra/docker/compose/docker-compose.dev.yml:148-169`: `setup-dev` extends the
  common dev config, aliases `setup`, profiles `all/setup/services`.
- `infra/docker/builder/setup/Dockerfile.setup.prod:284-355`: runner copies
  `apps/setup/.` (including `public/`), then `CMD ["bun","--bun","--cwd=apps/setup","run","start"]`.
- `apps/setup/package.json:6-16`: `build` is `next build`; `start` is
  `next start -p ${SETUP_PORT:-3016}`.

### 2.2 What works and should be reused

- **The presentation logic is already client-only.** No `next/*` imports exist
  under `apps/setup/src/components` or `apps/setup/src/lib/setup`; only
  `layout.tsx` uses `next/font/google`. That makes a Vite port mechanical, not a
  rewrite.
- **The wizard reducer is a good presentation machine.** `machine.ts:31-74`
  defines the two paths and step order; `:86-129` refuses to advance past an
  incomplete step; `:192-226` builds a trigger payload. It does not own setup
  state, which is the right shape.
- **Draft redaction is correct and tested.** `draft.ts` persists only host,
  database name, mode, policy and non-secret account fields; `draft.spec.ts`
  pins the redaction. The new UI keeps this behavior.
- **Task/progress semantics are honest.** `tasks.ts` never invents a step; the
  running screen never shows progress the stream did not report. This should
  move as-is.
- **The local pipe is correct for local mode.** `forward.ts` streams, preserves
  multiple `Set-Cookie`, and maps an unreachable upstream to 503. It should stay
  as the local shim, not be reimplemented in the UI.
- **The claim guard is a reasonable local edge guard.** `decideClaim` and its
  spec are pure; `CLAIMED_PATHS` is explicit. It is the right thing for local
  legacy mode, not for hosted.
- **The gate/exit-0 lifecycle is correct local behavior.** `boot.ts` asks the
  orchestrator; a configured node exits 0 so compose's `on-failure` does not
  loop it. The hosted UI has no process to withdraw.
- **The existing setup image is already unprivileged and stateless.** No Docker
  socket, no `node_config`, no ingress volume (AGENTS.md:20-34; the runner comment
  at `Dockerfile.setup.prod:279-283` is stale from the old app and contradicts
  both the compose service and AGENTS.md). That matches the target ownership
  model.

### 2.3 What is missing for the target

- A static UI build that can be served from a CDN with no Node process.
- A runtime mode/config layer selecting hosted relay vs local bridge without
  rebuilding the UI.
- An oRPC session contract shared by UI, relay, CLI and local bridge.
- A pairing/session flow that replaces `SETUP_CLAIM_TOKEN` in hosted mode.
- A UI-version manifest and deterministic CLI resolution of the required UI
  artifact.
- A local direct session bridge in the CLI (or local relay) that the UI can
  reach without container-to-host networking.
- Hosted final sign-in/hand-off behavior when `/api/auth/*` cannot be proxied.
- Static-host CSP/cache/asset-versioning policy.
- Tests that prove hosted and local run the same UI code against the same
  contract.

### 2.4 Conflicts with the target docs and the new hard requirements

| #   | Conflict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Where                                                                                                                                                  | Recommendation                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | The current app is a server (claim edge, gate, proxies), while `15-configurator.md` §15.9 says the UI only renders/submits/shows events and transport is not part of the UI.                                                                                                                                                                                                                                                                                                                                           | `apps/setup/src/proxy.ts`, `instrumentation.ts`, `app/setup/[[...path]]/route.ts`, `app/api/auth/[...path]/route.ts` vs `15-configurator.md:147-175`   | Move all of it to the local host/shim. The hosted artifact contains none of it.                                                                                                                                                  |
| C2  | `02-cli-onboarding.md` §2.7 says `apps/setup/**` (whole app) is deleted; the new dual-mode requirement says the local compose setup service must remain valid.                                                                                                                                                                                                                                                                                                                                                         | `02-cli-onboarding.md:216-224`, `00-shared-brief.md` "Deployment modes"                                                                                | Keep a minimal `apps/setup` local host and legacy proxy. Delete only the Next wizard/hosted pieces. Update 02's deletion table.                                                                                                  |
| C3  | `packages/configurator-protocol/src/channel.ts` is a custom `AsyncIterable` frame channel; the new stack-reuse rule bans bespoke JSON frames and requires oRPC contracts.                                                                                                                                                                                                                                                                                                                                              | `packages/configurator-protocol/src/channel.ts:4-9`, `00-shared-brief.md` "Stack reuse and transport"                                                  | The UI must not use this `Channel`. Keep the package only as schema/type definitions if useful, or delete its transport half. The wire is `setupSessionContract`. Report 06 owns the disposition.                                |
| C4  | Docs 03/15 describe the relay as an opaque, version-neutral frame router; the new rule says the relay and CLI tunnel are oRPC RPC peers over one WebSocket.                                                                                                                                                                                                                                                                                                                                                            | `03-configurator-protocol.md:31-56`, `15-configurator.md:43-50`, `00-shared-brief.md` "WebSocket and streaming"                                        | Adopt the outer `setupRelayContract`: `session.command` envelopes + sealed `session.events`; the inner `setupSessionContract` is AEAD ciphertext. The relay validates only the envelope. Update 03/15's "opaque frames" wording. |
| C5  | `03-configurator-protocol.md` §3.11 says build-on-demand/GC; `15-configurator.md` §15.6 says artifacts are kept and build-on-demand is a fallback.                                                                                                                                                                                                                                                                                                                                                                     | `03-configurator-protocol.md:224-241`, `15-configurator.md:115-124`                                                                                    | Follow 15.6: immutable artifacts, durable metadata, no GC required.                                                                                                                                                              |
| C6  | Two claim authorities disagree: the setup app reads/mints `SETUP_CLAIM_TOKEN` (`claim-runtime.ts:32-53`), while the orchestrator verifies `deriveSetupClaimToken(AUTH_SECRET)` (`wizard.controller.ts:329-340`, `setup-claim.ts:43-58`). A randomly generated token is not the derived token unless the installer writes it. The `x-setup-claim` header constant is also duplicated (`packages/contracts/bff/modules/setup/preflight.schema.ts:60-62`, `apps/api/shared/src/core/modules/setup/setup-claim.ts:33-36`). | `apps/setup/src/lib/server/claim-runtime.ts`, `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts`, `scripts/install.sh:256-257` | In hosted mode, pairing replaces both. In local legacy mode, make one authority explicit: either the setup app sends the derived value or the orchestrator verifies the env token. Do not ship both.                             |
| C7  | The shared brief says the CLI's session API is on `localhost:3100`; `15-configurator.md` §15.1 says `3100` is the orchestrator's internal port.                                                                                                                                                                                                                                                                                                                                                                        | `00-shared-brief.md` "Session API", `15-configurator.md:16-23`                                                                                         | The engine session API is a router on the existing `3100` host. `DEPLOYER_SESSION_BIND=127.0.0.1:3010` is the CLI's local pass-through; it owns no state. See §15. Report 09 owns the host.                                      |
| C8  | The current `configurator-protocol` commands have no `commandId`, use `patch` instead of a full configuration payload, and `implementation.completed` carries `success`; docs 03 §3.5–3.8 require `commandId`, `payload`, and separate `completed`/`failed`.                                                                                                                                                                                                                                                           | `packages/configurator-protocol/src/commands.ts`, `events.ts` vs `03-configurator-protocol.md:116-143`                                                 | Report 06 aligns the schemas. The UI should target the docs' message semantics, expressed as oRPC procedures/events.                                                                                                             |
| C9  | The current UI polls `/setup/health` and `getState` to derive the surface; the target UI should render only a session snapshot/events.                                                                                                                                                                                                                                                                                                                                                                                 | `apps/setup/src/lib/setup/hooks.ts:88-112`, `surface.ts:53-63`                                                                                         | New UI uses `session.snapshot`; the legacy adapter translates phase→session state server-side.                                                                                                                                   |
| C10 | The final sign-in assumes a same-origin `/api/auth/*` proxy; a hosted UI on a vendor domain cannot set a cookie for the customer's platform domain.                                                                                                                                                                                                                                                                                                                                                                    | `apps/setup/src/app/api/auth/[...path]/route.ts`, `running-screen.tsx:394-423`                                                                         | Local-only auth proxy; hosted hand-off to the platform login.                                                                                                                                                                    |
| C11 | `packages/ui/src/components/setup/**` is a second wizard implementation, still exported, but the current app does not import it.                                                                                                                                                                                                                                                                                                                                                                                       | `packages/ui/src/index.ts:1`, `packages/ui/src/components/setup/setup-wizard.tsx`                                                                      | Delete it after confirming no external consumer; keep only `@deployer/ui/dashboard`.                                                                                                                                             |
| C12 | The current setup app requires `ORCHESTRATOR_URL` and `SETUP_API_URL` at boot; a static hosted artifact has no env and no upstream.                                                                                                                                                                                                                                                                                                                                                                                    | `apps/setup/src/lib/env.ts:26-52`, `boot.ts:21-43`                                                                                                     | Hosted artifact has no env; local host keeps the six keys and adds only optional UI-runtime keys.                                                                                                                                |

---

## 3. Proposed design

### 3.1 Hosted UI format decision

| Option                  | Server required                                                           | Static/CDN           | Reuses current UI                               | Main problem                                                                                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------- | -------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Next app (today)        | Yes: route handlers, proxy, instrumentation                               | No                   | Yes                                             | The hosted side would need a Node server, a claim edge and a proxy — exactly the responsibilities the target moves off the UI.                                                                                           |
| Next `output: 'export'` | No at runtime, but build must remove route handlers/proxy/instrumentation | Yes                  | Mostly                                          | Next static export does not support Route Handlers/proxy/instrumentation; the app still ships the Next client runtime and Next-specific asset/link conventions for a one-page form. It reduces neither work nor surface. |
| **Vite/React SPA**      | No                                                                        | Yes, by construction | Yes: current components are already client-only | Needs a small amount of build/tooling work (fonts, CSS `@source` paths) and a host for local mode.                                                                                                                       |

**Recommendation: Vite + React.** The current wizard is already an SPA in
everything but name: `apps/setup/src/components/**` and `lib/setup/**` import
only React, `@deployer/ui/dashboard`, `lucide-react`, TanStack Query and Zod.
There is no `next/link`, `next/image`, `next/navigation` or server action. The
only Next-specific pieces are `layout.tsx` (Google fonts via `next/font`),
`page.tsx`'s `dynamic` export, `next.config.ts`, the route handlers, the proxy
and instrumentation. A Vite build produces a single
`index.html` plus content-hashed assets, which is exactly what an object-store/CDN
release and a local static directory both need.

Next static export is the fallback only if the team wants to keep Next tooling
for its own sake; it does not remove the route-handler/claim/gate work and it
adds Next's export constraints.

The artifact lives under `apps/setup/ui/` (not a second app) for one concrete
reason: the production Dockerfile prunes and copies the `@deployer/setup`
workspace, and it copies `apps/setup/.` into the runner
(`Dockerfile.setup.prod:284-328`). A UI in that directory is automatically in
the image, the prune graph and the build; a separate `apps/setup-ui` would need
Dockerfile and compose changes, which the dual-mode requirement forbids.

### 3.2 Topology and the two modes

```text
HOSTED (production)
  browser ──HTTPS / outer setupRelayContract──► relay edge ──outbound WSS / oRPC──► CLI
        │                              │                               │
        │  static artifact from CDN    │  session lifecycle            ▼
        └── /v34-1/ …                  │  pairing                 orchestrator
                                       │                          localhost:3100
                                       └── no route to the node

LOCAL (compose)
  browser ──HTTP / static──► setup container (apps/setup, port 3016)
        │                         │
        │  same artifact          ├── legacy: /setup/* → orchestrator
        │                         └── /api/auth/* → API (local only)
        │
        └── oRPC WS (loopback) ──► CLI bridge 127.0.0.1:3010 (inner contract)
                                      │
                                      ▼ orchestrator localhost:3100
```

The hosted browser never talks to the node. The local browser never needs the
relay. The UI code is identical; the runtime config chooses the transport. The
relay carries the outer envelope; the local CLI bridge carries the inner
contract and injects the engine token.

### 3.3 Runtime configuration

The artifact is immutable and contains no environment-specific URLs. Each host
serves a small, non-secret runtime document next to it:

```ts
// GET <artifact-root>/setup-runtime.json
export interface SetupRuntimeConfig {
    mode: 'hosted' | 'local'
    uiVersion: string
    protocolVersion: number
    transport:
        | { kind: 'orpc-http'; baseUrl: string } // hosted relay or local relay
        | { kind: 'orpc-ws'; url: string } // local direct CLI bridge
    /** Same-origin auth proxy for local auto sign-in; null in hosted mode. */
    authProxy: string | null
    /** Only during migration: the local setup container may still expose /setup/*. */
    legacyProxy: boolean
}
```

- Hosted: a static `setup-runtime.json` is published next to the artifact with
  `mode: 'hosted'`, `transport: { kind: 'orpc-http', baseUrl: 'https://setup.<domain>' }`,
  `authProxy: null`, `legacyProxy: false`.
- Local: `apps/setup` generates the document at request time with
  `mode: 'local'`, `transport: { kind: 'orpc-ws', url: 'ws://127.0.0.1:3010/rpc' }`,
  `authProxy: '/api/auth'`, `legacyProxy: true`.
- The document contains no secret and is served `Cache-Control: no-store`.
- Session identity travels in the URL fragment, never the query:
  `https://setup.<domain>/v34-1/#s=ABC123&pair=<claim>&fp=<fingerprint>`.
  The UI reads the fragment once, keeps the claim/fingerprint in memory, replaces
  the fragment without `pair`/`fp`, then proves the claim via
  `session.describe`/`session.hello`; the CLI verifies and answers
  `session.paired`. The relay never sees the claim.
- The fragment is stripped before any request; it never appears in relay logs,
  `Referer`, CDN logs or analytics.

### 3.4 The `Channel` interface (oRPC, not frames)

The old `Channel` in `packages/configurator-protocol/src/channel.ts` is a
transport contract with `AsyncIterable<ConfiguratorCommand>` and
`send(event)`. It is not suitable for the UI under the stack-reuse rule: it is a
second wire protocol and it forces a custom socket/SSE implementation. The UI's
`Channel` is a **typed port over the oRPC session contract**:

```ts
// apps/setup/ui/src/transport/channel.ts
import type { ContractRouterClient } from '@orpc/contract'
import type { setupSessionContract } from '@deployer/setup-contracts'

export type SetupSessionClient = ContractRouterClient<
    typeof setupSessionContract
>

export interface SetupSessionChannel {
    /** Refresh-safe read. Always returns the current engine snapshot. */
    snapshot(): Promise<SetupSnapshot>

    /**
     * Yields a snapshot first, then deltas. The oRPC event iterator handles the
     * SSE framing; this interface never sees raw SSE.
     */
    events(options: {
        afterSequence?: number
        signal: AbortSignal
    }): AsyncIterable<SetupStreamEvent>

    update(input: SetupConfigurationUpdate): Promise<SetupSnapshot>
    validate(input: { revision: number }): Promise<SetupValidationView>
    apply(input: {
        revision: number
        operationId: string
    }): Promise<SetupSnapshot>
    cancel(input: { operationId: string }): Promise<SetupSnapshot>
    retry(input: { operationId: string }): Promise<SetupSnapshot>
    preflight(): Promise<SetupPreflightReport>
    probeDatabase(input: SetupProbeDbInput): Promise<SetupProbeDbResult>
    destination(): Promise<SetupPostSetupDestination>
    health(): Promise<SetupSessionHealth>
    close(): Promise<void>
}
```

`createChannel` is a thin wrapper over the generated oRPC client; it adds no
wire behavior:

```ts
export function createChannel(client: SetupSessionClient): SetupSessionChannel
```

Adapters are oRPC link factories; the hosted one also wraps the inner contract in
the outer AEAD envelope:

| Adapter                    | Browser transport                                                                                                                          | Use                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createHostedChannel`      | `RPCLink` (`@orpc/client/fetch`) to `https://setup.<domain>/rpc`; `setupRelayContract.session.command` envelopes + sealed `session.events` | Hosted production; the relay is an oRPC peer on the outer contract and never sees the inner payload                                                        |
| `createLocalRelayChannel`  | Same outer `setupRelayContract`, base URL `http://127.0.0.1:<relay>`                                                                       | Optional local relay, same path as hosted                                                                                                                  |
| `createLocalBridgeChannel` | `RPCLink` from `@orpc/client/websocket` to `ws://127.0.0.1:3010/rpc`; inner `setupSessionContract`                                         | Local UI; a typed oRPC **pass-through** to the orchestrator's `3100` session API. It holds the per-run engine token and adds no run state or event buffer. |
| `createLegacyChannel`      | `OpenAPILink` to same-origin `/setup/*`; `setupAppContract`; event iterator from `getInitializeStream`                                     | Migration only; deleted at cutover                                                                                                                         |

Why the local bridge is a WebSocket: the browser can reach
`127.0.0.1:3010` without the setup container needing `host.docker.internal` or
an `extra_hosts` entry, which would be a compose change. WebSocket also avoids
CORS preflights for the command calls. The bridge binds loopback only and checks
the `Origin` header (see §12).

The bridge is **not** the session API. The engine API is the orchestrator's
existing `3100` router (`/setup/session/*`); the bridge forwards the same
`setupSessionContract` calls to it, injecting the CLI-generated per-run token.
The setup container does not proxy the new session API; it serves only the
static UI and the legacy `/setup/*` proxy.

The hosted browser↔relay hop is HTTPS + SSE by default, not a hand-written WSS
frame pipe: commands are outer `session.command` envelopes, progress is the
sealed `session.events` iterator. The CLI↔relay hop is the persistent oRPC
WebSocket. If a future surface truly needs bidirectional streaming, it uses the
same oRPC WebSocket link, not a new protocol.

### 3.5 Versioned artifacts

Three versions, never collapsed:

| Version             | Example                                     | Owner                                        | Purpose                      |
| ------------------- | ------------------------------------------- | -------------------------------------------- | ---------------------------- |
| `deploymentVersion` | `34.2.7`                                    | release/CLI                                  | What the operator runs       |
| `uiVersion`         | `34-1` (`<deployment-major>-<ui-revision>`) | UI release                                   | Which immutable bundle loads |
| `protocolVersion`   | `1`                                         | `@deployer/configurator-protocol` / contract | Message compatibility        |

`uiVersion` is deliberately not semver: it names a UI bundle and its protocol
pair. A UI release may ship without a deployment release, but it still increments
its revision. Several UI versions may share one protocol version.

**URL scheme.** Canonical artifact root:

```text
https://setup.<domain>/v<major>-<revision>/
```

Session URL (fragment form, path-agnostic artifact):

```text
https://setup.<domain>/v34-1/#s=ABC123&pair=<secret>
```

The docs' wildcard form `https://v34-1.setup.<domain>/` and path form
`/v34-1/s/ABC123` are optional aliases. The recommendation is the single-host
path form because it needs one DNS record and one certificate, keeps the relay
same-origin (`/rpc`), avoids wildcard TLS, and lets the artifact use relative
asset URLs. If the edge can rewrite `/v34-1/s/*` to `/v34-1/index.html`, the
pretty path form works with the same bytes; the UI's router is hash-based so no
server fallback is required.

**Artifact layout** (immutable; published once):

```text
v34-1/
  index.html
  manifest.json             # uiVersion, protocolVersion, commit, sha256, files
  assets/
    index-<hash>.js
    index-<hash>.css
    <font>-<hash>.woff2
  setup-runtime.json        # HOST-PROVIDED, not part of the artifact hash
```

`setup-runtime.json` is served at the artifact root by the host but is not part
of the immutable build: hosted publishes a static copy, local generates it at
request time. It is excluded from `manifest.json`/the artifact SHA-256, is
`no-store`, and contains no secret. The same rule applies to any future
host-specific bootstrap file: the immutable artifact is `index.html` + hashed
assets + `manifest.json` only.

`manifest.json` is the record the host and release tooling can verify; it is not
a substitute for the release manifest (report 11). The release manifest maps a
deployment version to `uiVersion`, `protocolVersion`, artifact URL, SHA-256 and
commit. The artifact is disposable; the metadata is durable (per
`15-configurator.md` §15.6).

The relay is shared across UI versions: it serves/routes many immutable artifact
versions and rejects only a pair it does not know or a protocol it cannot speak.
There is no per-version relay and no per-version protocol fork.

**How the CLI picks the UI version:**

- `production`: the CLI ships a generated `release-manifest.json` (embedded at
  build time) with `deploymentVersion`, `uiVersion`, `protocolVersion`,
  `artifactUrl`, `sha256`. It sends `uiVersion` and `protocolVersion` at
  `session.create`. It never asks for "latest".
- `local`: the CLI reads `GET <setup-origin>/ui-manifest.json` from the
  local setup service, which reports the version baked into the image. The image
  is the authority in local mode because it is the thing actually serving the
  files. The CLI checks `protocolVersion` compatibility; `uiVersion` may differ
  from the CLI's embedded release manifest in local builds, and that is allowed.
- `production` with no hosted side: fail with `HOSTED_SETUP_UNAVAILABLE`; do not
  fall back to the local artifact. `local` with a missing image artifact: fail
  with `UI_ARTIFACT_UNAVAILABLE`; do not fall back to a network version.

**Immutability rules:**

- A version path is written once. A rebuild of the same `uiVersion` is a
  different artifact and must get a new `uiVersion` (or a new release).
- The relay rejects an unsupported `(uiVersion, protocolVersion)` pair at
  `session.create`; the UI never silently talks to an incompatible node.
- The local setup service reports its `ui-manifest.json`; the CLI compares the
  `protocolVersion` with the bridge it is about to run and refuses before
  opening a browser. It does not serve a form it cannot complete.
- No service worker. A stale wizard cache is worse than a reload.

### 3.6 Local fallback

The local fallback has three layers, in order of preference:

1. **Static UI served by the existing compose `setup` service.**
   `apps/setup` serves `public/ui/v<version>/` at `/v34-1/` and generates
   `setup-runtime.json`. It keeps its existing `/setup/*` and `/api/auth/*`
   routes for the legacy adapter. It holds no Docker/state/ingress privileges
   and does not proxy the new session API.
2. **CLI-hosted loopback bridge (recommended new path).**
   The CLI exposes a typed oRPC **pass-through** at
   `ws://127.0.0.1:3010/rpc`. It forwards the same `setupSessionContract` to the
   orchestrator's `3100` `/setup/session/*` API, injects the CLI-generated
   per-run token, and unseals/forwards secrets. It holds **no run state and no
   event buffer**; the orchestrator remains the only setup API and decision
   engine. The browser gets the URL from `setup-runtime.json`; no compose
   service, no container-to-host network, no CORS.
3. **Optional local relay.**
   A compose profile (`relay`) runs the same relay artifact on
   `ws://127.0.0.1:8787/rpc`. This is for testing the hosted path and for
   developers who want the exact hosted topology. It is never mandatory.

The legacy path remains during migration: `SETUP_UI=legacy` makes `apps/setup`
render the current Next page and use `/setup/*` + `/setup/stream` exactly as
today. `SETUP_UI=new` renders the static UI and uses one of the new adapters.
The flag is read by the local host, not compiled into the artifact.

Keeping `apps/setup` is not a compatibility shim: it is the local deployment
host required by the dual-mode rule, and the hosted path never imports or calls
it. After cutover, the Next wizard and proxy code are deleted; the remaining app
is a static artifact host plus an optional legacy adapter, not a second
implementation of setup.

The setup container **does not** reverse-proxy the new session API. Doing so
would require it to hold the engine's per-run token, which violates its
no-secrets/no-state rule. The browser reaches the CLI `3010` pass-through
directly; the setup container serves only the immutable artifact and the legacy
`/setup/*` pipe.

**Configure mode.** The current gate withdraws the setup container once
`node_config.setupState = setup_done` (`boot.ts:30-43`,
`setup-session.service.ts:55-64`). The target `deployer configure` (11.4) needs a
UI on a configured node. Two options:

- hosted UI + a new CLI session (production), or
- for local dev, a CLI-served static artifact (the CLI can serve the same
  `v34-1/` directory on loopback) or a `SETUP_UI_MODE=configure` on the local
  host that serves the UI and bypasses the setup gate but still proxies nothing
  stateful.

Recommendation: `configure` uses the hosted UI in production and a CLI-served
static artifact in local mode. Do not weaken the `already-configured` gate for
first-run.

### 3.7 State ownership

The UI owns exactly four things:

| Owns                                                                    | Not owned                                            |
| ----------------------------------------------------------------------- | ---------------------------------------------------- |
| The presentation draft (`Draft`), current screen, attempted-field state | `node_config`, `setupState`, `setup_done`            |
| The revision it is editing and the server snapshot it last saw          | Docker, swarm, ingress files, migrations             |
| Rendering `session.snapshot` and the event iterator                     | Deciding whether the node is configured              |
| Submitting `session.update`, `session.validate`, `session.apply`        | Deciding whether the form is deployable on this node |

Rules:

- The UI never imports `@deployer/orchestrator`, `node:fs`, `node:child_process`,
  Docker clients, `@deployer/contracts-entities` node-config schemas, or
  `@deployer/bff-contracts`' `setupAppContract` (except the legacy adapter).
- The UI never reads `/setup/health`, `/setup/state` or `/setup/trigger` in
  hosted mode. The only reads are the session contract.
- The legacy adapter is server-side (inside `apps/setup`): it maps the
  orchestrator's phase/health/stream into `SetupSessionSnapshot`/events. The UI
  does not see phase names such as `clustering` or `handover`.
- `deriveScreen(snapshot)` replaces `deriveSurface({ configured, phase, ... })`.
  It is a pure projection of the session snapshot, not a second setup state
  machine. The setup decision machine remains in the orchestrator (report 10).
- The UI may compute presentation-only facts: whether a field is locally
  well-formed, whether the review has missing non-secret fields, which step is
  current. It must never compute "the install succeeded" from anything other
  than `implementation.completed` and the final snapshot.

### 3.8 Auth and claim in the hosted model

**Hosted pairing replaces the claim, and the CLI mints the claim.** The CLI is
the root of trust because the operator had to run it on the node. The relay is
untrusted for confidentiality: it must never generate, learn or return the
claim/pair secret. It receives at most a hash/commitment for abuse control. The
flow follows report 13 §4.4/§4.6:

1. CLI generates `sessionId`, a **256-bit** `claimToken` (the `pair` value),
   `cliEphemeralKey` and `cliNonce`. It writes only `claimHash`/session metadata
   to a `0600` state file.
2. CLI calls `session.create` on the relay with `sessionId`, `uiVersion`,
   `protocolVersion`, `deploymentVersion`, `mode`, an optional `claimCommitment`,
   `cliPublicKey`, `cliNonce` and `keyMac = HMAC-SHA256(claimToken, "cli-key" ||
sessionId || cliPublicKey || cliNonce)`. It does **not** send the claim.
3. Relay returns `sessionId`, `browserUrl` (no fragment), `tunnelUrl`,
   `tunnelCredential`, `expiresAt`. The relay never sees the claim or the E2E
   key; it has no `pairSecret` to issue and no `session.pair` validator. It may
   receive the commitment for abuse control only.
4. CLI prints
   `https://<ui>/<version>/#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>`,
   plus a QR code and an optional short pairing code.
5. Browser loads the static artifact. It reads the fragment once, strips
   `pair`/`fp` with `history.replaceState`, and keeps the claim/fingerprint in
   memory only (never `localStorage`). It calls `session.describe`, verifies
   `keyMac` under the claim, then calls `session.hello` with its ephemeral public
   key, nonces and `claimProof`.
6. Relay forwards the opaque hello to the CLI. The CLI verifies the claim proof,
   `sessionId`, expiry, single-use and nonces, then **prompts the terminal** with
   the relay-reported IP and the CLI key fingerprint. Only `y` continues.
7. CLI derives the E2E key with X25519 + HKDF-SHA256 and replies with
   `session.paired` (AEAD-encrypted under that key). The browser verifies the
   proof/fingerprint, derives the same key, and discards the claim. All later
   commands/events are AEAD envelopes; the relay sees ciphertext and metadata.
8. The relay may issue an HttpOnly, `Secure`, `SameSite=Lax`, `__Host-` cookie as
   a routing ticket. It is not a credential and is not JS-readable. The CLI gates
   every command/event; the relay's session state is not trusted for
   authorization.
9. Before `session.apply`, the CLI prints a short apply code and a revision
   summary hash; the UI must echo the code. This is the control that survives a
   compromised UI/relay. The engine apply is forwarded only after the CLI accepts
   the echo (or the operator explicitly waives it with `--yes`).

On the wire, the pairing calls are carried inside
`setupRelayContract.session.command` envelopes; the relay sees only the envelope
kind and ciphertext. There is no relay-side `session.pair` procedure and no
relay-issued pair secret.

Properties:

- The claim is per-run, random, single-use, short-lived and rate-limited on
  failure. It travels only in the fragment; it is never a query parameter, a
  request header, a log line or a relay-visible value.
- The E2E key uses the existing repo primitives
  (`packages/effect/infra/src/crypto/x25519.ts`,
  `apps/api/shared/src/core/modules/secrets/sealed-box.ts`):
  X25519 + HKDF-SHA256 + AES-256-GCM. No libsodium/age/second crypto stack.
- The browser never holds the engine token. In local mode the CLI `3010`
  pass-through holds the per-run `SETUP_SESSION_TOKEN_FILE` token and injects it
  when forwarding to the orchestrator's `3100` session API.
- The CLI tunnel credential is separate, single-session and short-lived.
- The relay never reaches `/orchestrator/*`; the CLI dials out.
- A browser refresh can use the E2E key in `sessionStorage` (short TTL) or
  re-pair with a new CLI-printed link/code. The relay-issued routing cookie does
  not authorize engine calls.
- For `deployer configure` on a live platform, the CLI session creation is
  authenticated by the operator's CLI credential (report 04); the browser
  pairing and terminal approval still apply. The UI shows a `configure` variant
  of the same screens.

**Local legacy claim.** `SETUP_CLAIM_TOKEN` remains for `/setup/*` only. It is
not sent to the new session bridge. The new local bridge uses the same
CLI-minted claim/pair handshake as hosted, with the CLI as the authority and no
relay in the path; the setup container never sees the claim. The `3010`
pass-through holds the per-run engine token and forwards to the orchestrator's
`3100` API. If the local host serves both, the UI selects the adapter from
`setup-runtime.json`; it never mixes claim headers into session calls. Before
this mode is declared done, resolve C6: the setup app and the orchestrator must
agree on one claim value (the env token or the `AUTH_SECRET`-derived token),
otherwise a generated local claim is refused by the wizard controller.

**`/api/auth/*` when the UI is remote.** The hosted UI does **not** proxy auth:

- The admin password is a secret. It is sealed to the CLI or prompted on the
  CLI's terminal; it never travels in `session.update` or an event.
- The hosted origin cannot write a cookie for the customer's platform domain.
  Cross-site cookies with `SameSite=None` are increasingly blocked and would
  still require the platform API to allow the hosted origin.
- After `implementation.completed`, the UI shows the admin email (non-secret)
  and the platform destination from `result.destination`. The button opens the
  platform; the operator signs in there. This is the baseline.
- Local mode keeps `apps/setup/src/app/api/auth/[...path]/route.ts` and
  `lib/setup/auth.ts`; the cookie is first-party on `setup.<host>`, which is the
  same registrable domain as the dashboard, so auto sign-in still works.
- Optional phase-2 seamless hosted sign-in: after handover, the CLI (which holds
  the sealed admin password) mints a single-use, short-lived sign-in URL and
  returns it in `implementation.completed.result`. The URL must be bound to a
  browser nonce, expire in seconds, and be logged nowhere. This is not baseline;
  it increases the blast radius of a relay compromise.

### 3.9 Screen map and protocol mapping

Screens are a projection of `(session.phase, revision, draft, implementation)`.
The `configure` variant skips first-run-only screens and pre-fills the snapshot
configuration.

| Screen          | When                                                          | User action                                                           | oRPC call                                            | Events consumed             | Next                               |
| --------------- | ------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------- | ---------------------------------- |
| `boot`          | Page loads                                                    | none                                                                  | `session.snapshot`                                   | snapshot                    | `start` / `progress` / `withdrawn` |
| `start`         | Fresh node, no strategy                                       | Choose "Start a new platform" or "Join an existing cluster"           | `session.update` (revision n)                        | snapshot                    | `local-server` or `join`           |
| `local-server`  | `strategy = local`                                            | Role, advertise address, dashboard                                    | `session.update`                                     | snapshot                    | `database`                         |
| `database`      | `strategy = local`                                            | Managed vs existing PostgreSQL; existing URL seeded                   | `session.update` + `session.probeDatabase`           | snapshot / probe result     | `account`                          |
| `account`       | `strategy = local`                                            | Username, email, password (sealed)                                    | `session.update` (non-secret + `secrets`)            | snapshot                    | `review`                           |
| `join`          | `strategy = remote`                                           | Join token (sealed), role                                             | `session.update` (role + `secrets`)                  | snapshot                    | `review`                           |
| `review`        | Draft complete                                                | Review the plan, press Continue                                       | `session.validate`                                   | snapshot.validation         | `authorize`                        |
| `authorize`     | Review validated                                              | Read the code/hash on the CLI terminal and type it; or `--yes` waiver | `session.apply` only after the CLI accepts the echo  | `session.state`             | `progress`                         |
| `progress`      | Applying or terminal                                          | Watch steps/logs; retry failed step; cancel before the gate           | `session.events`; `session.cancel` / `session.retry` | snapshot/step/log/terminal  | `final-sign-in` / `done`           |
| `final-sign-in` | `succeeded`, local mode, `authProxy` non-null                 | Auto sign-in with the in-memory password, then open destination       | local `/api/auth` (not oRPC)                         | none                        | `done`                             |
| `handoff`       | `succeeded`, hosted mode                                      | Open the platform and sign in there                                   | none                                                 | none                        | external                           |
| `done`          | Snapshot says succeeded                                       | Open dashboard / API console                                          | `session.destination`                                | snapshot                    | external                           |
| `withdrawn`     | Snapshot says configured, or session expired after completion | None; show why and where to go                                        | none                                                 | snapshot                    | external                           |
| `expired`       | Session TTL or CLI gone past limit                            | Re-run `deployer start`                                               | none                                                 | `session.health` / snapshot | —                                  |
| `error`         | Typed failure not recoverable                                 | Retry / open logs / change answers                                    | depends                                              | snapshot.error              | —                                  |

Current-to-new mapping:

| Current step                 | New screen                                   | Current source                          |
| ---------------------------- | -------------------------------------------- | --------------------------------------- |
| `start`                      | `start`                                      | `steps.tsx:49-97`, `wizard.tsx:57-84`   |
| `server`                     | `local-server`                               | `steps.tsx:177-215`                     |
| `database`                   | `database`                                   | `steps.tsx:226-367`                     |
| `account`                    | `account`                                    | `steps.tsx:391-496`                     |
| `join`                       | `join`                                       | `steps.tsx:498-566`                     |
| `review`                     | `review` + `authorize`                       | `steps.tsx:636-688`                     |
| running + final verification | `progress`                                   | `running-screen.tsx`, `verification.ts` |
| final sign-in                | `final-sign-in` (local) / `handoff` (hosted) | `running-screen.tsx:394-423`            |
| done                         | `done` / `withdrawn`                         | `status-screens.tsx:123-205`            |

Protocol mapping (merged contract; report 10 owns the schema):

| UI action              | Procedure                                                               | Response/event                                                             |
| ---------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Load/refresh           | `session.snapshot`                                                      | `SetupSnapshot`                                                            |
| Open stream            | `session.events({ afterSequence })`                                     | `SetupStreamEvent`: snapshot first, then deltas; `reset: true` on overflow |
| Continue with draft    | `session.update({ revision, commandId, patch, secrets? })`              | `SetupSnapshot`                                                            |
| Validate               | `session.validate({ revision })`                                        | `SetupValidationView`                                                      |
| Probe existing DB      | `session.probeDatabase`                                                 | `SetupProbeDbResult`                                                       |
| Provide password/token | `session.update({ secrets })` with `sealedSecretSchema` or `cli-prompt` | `SetupSnapshot`                                                            |
| Review Apply           | `session.apply({ revision, operationId })` after the terminal code echo | `SetupSnapshot` + `session.events`                                         |
| Cancel                 | `session.cancel({ operationId })`                                       | `SetupSnapshot`                                                            |
| Retry                  | `session.retry({ operationId })`                                        | `SetupSnapshot`                                                            |
| Keepalive / discovery  | `session.health`                                                        | `SetupSessionHealth`                                                       |
| Destination            | `session.destination`                                                   | `SetupPostSetupDestination`                                                |

The UI consumes `setupStreamEventSchema` directly (`snapshot`, `step_detail`,
`log`, `completed`, `error`, `heartbeat`); there is no second
`implementation.*` engine vocabulary. The legacy adapter maps the old stream
only for the transitional `/setup/*` path. `heartbeat` is transport liveness,
not a rendered step.

Final verification remains a presentation check, not a second state machine. The
CLI emits the server-side verdict as two progress steps (`verify_api`,
`verify_web`) after handover; the UI may additionally run its own `no-cors`
probe for the operator's network, but a failed browser probe is shown as a
warning, never converted into "setup failed" or into a success the CLI did not
report. This preserves the current `verification.ts` behavior while keeping the
decision on the node.

Mesh onboarding (`components/setup/mesh-panel.tsx`) is **not** a hosted screen.
A hosted UI must not call the node's agent. For local mode it remains an optional
disclosure/diagnostic, or moves to `deployer doctor`/`deployer join`. The
first-run `start` screen should not show it in hosted mode.

Post-setup hints (`DoneScreen`'s `usePostSetupHints`/`useDismissHint`,
`status-screens.tsx:123-205`) are a dashboard concern. The hosted UI does not
call them; it shows the destination and the admin email. The local legacy
adapter may keep the current hint behavior until cutover. This is the one place
where the hosted done screen intentionally has less than today's local screen.

### 3.10 Build and packaging

**Vite build.** `apps/setup/ui/vite.config.ts`:

- `root: __dirname` (the `ui/` directory; do not set `root: 'ui'` from a config
  that already lives in `ui/`), `base: './'` so the same `index.html` works at
  `/v34-1/` hosted and `/ui/v34-1/` locally.
- `build.outDir: '../public/ui/<uiVersion>'`, `emptyOutDir: true`.
- `assetsDir: 'assets'`; content-hashed names:
  `assets/[name]-[hash].js`, `assets/[name]-[hash].css`,
  `assets/[name]-[hash][extname]`.
- `target: 'es2022'`, `sourcemap: false` (upload private source maps to error
  reporting if needed; never publish them next to the artifact).
- `manifest: true` so the release job can compute the file list and hashes.
- Plugins: `@vitejs/plugin-react` and the Tailwind Vite plugin. Fonts are
  self-hosted `@font-face` (woff2), not `next/font/google`.
- `@deployer/ui/dashboard` is TypeScript source, not a prebuilt bundle: alias it
  or exclude it from `optimizeDeps` so Vite transpiles it. The stylesheet's
  `@source` must point at `packages/ui/src/dashboard/**/*.{ts,tsx}` and the
  vendor stylesheet path must be adjusted for the new `ui/src/styles/` location;
  the current `apps/setup/src/app/globals.css` paths are relative to that file.
- React Compiler is optional in Vite. Next enables it
  (`apps/setup/next.config.ts:52-54`); if the team wants the same optimization,
  add `babel-plugin-react-compiler` to the Vite React plugin. It is not a
  correctness requirement and should not block the port.
- The build injects `SETUP_UI_VERSION`, `SETUP_PROTOCOL_VERSION`,
  `SETUP_RELEASE_COMMIT` and `SETUP_UI_BASE` via `define`/`import.meta.env`.

The package scripts become:

```json
{
    "build:ui": "vite build --config ui/vite.config.ts",
    "build": "bun run build:ui && next build",
    "start": "next start -p ${SETUP_PORT:-3016}"
}
```

`build:ui` alone is the hosted publication job; `build` is the local image
job. `Dockerfile.setup.prod`'s existing `turbo run build --filter=@deployer/setup...`
runs `build`, so the UI ends up in `apps/setup/public/ui/<version>/` inside the
runner copy. No Dockerfile edit is required.

`apps/setup/ui` gets its own `tsconfig.json`; the Next app's `tsconfig.json` must
exclude `ui/**` so `next build` does not type-check Vite-only imports (and so
the two React/TSX graphs do not fight over `jsx` settings). The workspace lint
can cover both, but the Next build should see only `src/`.

**Static hosting.** The release job uploads the contents of
`apps/setup/public/ui/<uiVersion>/` to
`<bucket>/v<major>-<revision>/` and publishes the release manifest. The CDN
serves:

| Path                        | Cache-Control                         | Notes                                                           |
| --------------------------- | ------------------------------------- | --------------------------------------------------------------- |
| `/v34-1/assets/*`           | `public, max-age=31536000, immutable` | Content-hashed; never reuse a filename                          |
| `/v34-1/index.html`         | `no-cache`                            | The shell; version path is immutable but HTML should revalidate |
| `/v34-1/manifest.json`      | `public, max-age=300`                 | Versioned metadata                                              |
| `/v34-1/setup-runtime.json` | `no-store`                            | Host-specific, no secret                                        |
| `/v34-1/*.woff2`            | `public, max-age=31536000, immutable` | Self-hosted fonts                                               |

Headers (hosted):

```text
Content-Security-Policy: default-src 'none'; script-src 'self';
  style-src 'self'; style-src-attr 'unsafe-inline';
  img-src 'self' data:; font-src 'self'; connect-src 'self' https://setup.<domain>;
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
```

The local `apps/setup` static host sends the same headers plus
`connect-src` entries for `ws://127.0.0.1:3010`, `http://127.0.0.1:3010` (the
optional same-origin proxy) and the optional local relay
(`ws://127.0.0.1:8787`). CSP is a response header, not only a `<meta>` tag,
because `frame-ancestors` and some `connect-src` behavior require headers. The
artifact itself does not embed a mode-specific CSP.

**Asset versioning / integrity.** Every JS/CSS/font file is content-hashed and
referenced relatively from `index.html`. `manifest.json` records the
`uiVersion`, `protocolVersion`, commit and a SHA-256 for each file; the release
manifest records the artifact root hash. The relay may verify the hash before
issuing a session URL; the local host verifies the served directory against its
manifest at boot and refuses to serve a mismatch. SRI is added to the entry
script tags by the release job where the static host supports it; the immutable
URL + hash is the primary control.

**Compression.** The CDN compresses with Brotli/gzip. Local Next keeps
`compress: false` (`apps/setup/next.config.ts:56-58`) because the setup stream
must not be buffered; static UI assets are small enough that uncompressed local
serving is acceptable. A future minimal static server can compress `.js/.css`
without touching the SSE route.

**No service worker, no runtime CDN dependencies.** The wizard must not run old
code from a cache and must not fetch fonts/scripts from a third party; both are
security and correctness requirements, not preferences.

---

## 4. Dual-mode impact

### 4.1 Production vs local

| Concern              | `production` (default)                                                                       | `local`                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| UI artifact source   | Hosted CDN/object storage at `/v<major>-<rev>/`                                              | `apps/setup` image at `public/ui/v<major>-<rev>/`, served by the compose `setup` service                                      |
| UI version authority | CLI's embedded `release-manifest.json`; relay validates it exists and supports the protocol  | The local setup service's `ui-manifest.json`; the image is the authority                                                      |
| Artifact hash        | Release manifest pins SHA-256; relay/edge can verify                                         | Image manifest records SHA-256; CLI can verify the served files                                                               |
| Transport            | Browser: outer `setupRelayContract` over HTTPS + SSE. CLI: outbound oRPC WSS to relay        | Browser: inner `setupSessionContract` via the CLI `3010` bridge (default), optional local relay (outer), or legacy `/setup/*` |
| Session creation     | Relay `session.create` over HTTPS                                                            | CLI local session service; no relay required                                                                                  |
| Pairing/claim        | CLI-minted 256-bit claim in the fragment; relay commitment only; X25519/HKDF/AES-GCM E2E key | Same CLI-minted claim for the bridge; `SETUP_CLAIM_TOKEN` only for legacy `/setup/*`                                          |
| Auth hand-off        | No `/api/auth` proxy; open the platform and sign in there                                    | Existing same-origin `/api/auth` proxy; auto sign-in when the password is in memory                                           |
| State owner          | CLI + orchestrator                                                                           | CLI + orchestrator                                                                                                            |
| Setup container      | Not used                                                                                     | Existing `setup` service, unchanged compose contract                                                                          |
| Hosted side absent   | Fail `HOSTED_SETUP_UNAVAILABLE`; no local fallback                                           | Works fully offline                                                                                                           |
| `deployer status`    | `Mode production`, `UI 34-1 (hosted)`, `Protocol 1`                                          | `Mode local`, `UI 34-1 (image)`, `Protocol 1`                                                                                 |

`start`, `stop`, `upgrade` and `doctor` use the same resolver and print the same
mode/UI/protocol/source line; the exact command output belongs to reports 01/03/12.
No command infers the UI source from a URL it happens to find.

### 4.2 How the existing setup Compose service and Dockerfiles keep working unchanged

The requirement is that the CLI must not require edits to the compose stacks,
must not make new services mandatory, and must not rewrite them at runtime. The
design meets that by changing only what `apps/setup` builds and serves inside
the existing image:

| Existing artifact                                                  | What stays                                                                                                                                                             | What changes inside it                                                                                                                                       |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `infra/docker/compose/common/setup/docker-compose.config.prod.yml` | Service name `setup`, build context, `Dockerfile.setup.prod`, `ORCHESTRATOR_URL`, `SETUP_API_URL`, `SETUP_CLAIM_TOKEN`, healthcheck `/setup/health`, no published port | Nothing required. New optional env keys have defaults.                                                                                                       |
| `infra/docker/compose/common/setup/docker-compose.config.dev.yml`  | Service name `setup`, `SETUP_PORT=3016`, `develop.watch`, healthcheck                                                                                                  | Nothing required.                                                                                                                                            |
| `infra/docker/compose/docker-compose.prod.yml`                     | `setup-prod`, `depends_on: svc-orchestrator`, aliases `setup`                                                                                                          | Nothing.                                                                                                                                                     |
| `infra/docker/compose/docker-compose.dev.yml`                      | `setup-dev`, aliases `setup`, profiles                                                                                                                                 | Nothing.                                                                                                                                                     |
| `infra/docker/builder/setup/Dockerfile.setup.prod`                 | Stages, prune scope `@deployer/setup`, builder command, runner copy of `apps/setup/.`, `CMD ... run start`                                                             | Nothing: `apps/setup/package.json`'s `build` now also emits `public/ui/v<version>/`; the existing `turbo run build --filter=@deployer/setup...` produces it. |
| `apps/setup/package.json`                                          | `start` remains `next start -p ${SETUP_PORT:-3016}`                                                                                                                    | `build` becomes `bun run build:ui && next build`; add `build:ui` (Vite). This is a package change, not a compose change.                                     |
| `apps/setup/src/instrumentation.ts` / `boot.ts`                    | Gate ask and exit-0 behavior                                                                                                                                           | No change for local first-run.                                                                                                                               |
| `apps/setup/src/app/setup/[[...path]]/route.ts`                    | `/setup/*` pipe                                                                                                                                                        | No change while `legacyProxy` is on.                                                                                                                         |
| `apps/setup/src/app/api/auth/[...path]/route.ts`                   | `/api/auth/*` pipe                                                                                                                                                     | No change for local mode.                                                                                                                                    |

Local mode uses the **production** `Dockerfile.setup.prod`, not a reduced dev
image, satisfying the "local builds production images" rule. This is the
`DEPLOYER_ENV=local --image-source=local-build` verification path.
`docker-compose.dev.yml` still builds its dev image through
`Dockerfile.app.dev` for the inner loop; that is a developer convenience, not
the `local` deployment mode, and it is not what the CLI's artifact resolver
selects. In the dev loop, run `bun run build:ui` once before `SETUP_UI=new` (or
run Vite on its own port and point `setup-runtime.json` at it); the compose
`develop.watch` sync carries `apps/setup/public/ui/` into the container.

No new mandatory profile: the optional `relay` profile is additive; a local run
without it uses the direct CLI bridge. `setup` remains the only long-running
service in the prod profile.

**One caveat:** the prod `setup` image's `CMD` runs `next start`, so the local
host remains Next during migration. That is intentional: it keeps the Dockerfile
and compose contract unchanged. Replacing Next with a minimal Bun static server
is a later optimization that must preserve the same `start` script and port.

### 4.3 Production may be structurally wired before the hosted side exists

- `production` with no relay/registry: `deployer start` fails at
  `session.create` with `HOSTED_SETUP_UNAVAILABLE`, prints the missing endpoint,
  and points at the explicit `--setup-ui=local` override. It does **not** silently
  use the local artifact.
- `local` with no local image: `deployer start` fails with
  `UI_ARTIFACT_UNAVAILABLE`; it does not pull a hosted version.
- A production run never reads `apps/setup/public/ui`; a local run never reads
  the CDN.

---

## 5. Stack alignment (oRPC, shared schemas, no custom SSE)

### 5.1 One wire surface

The UI, relay, CLI session bridge and legacy adapter all speak oRPC. There is no
UI-local JSON frame protocol. There are **two** contracts:

- `setupSessionContract` — the **inner**, plaintext domain contract above. It is
  served by the orchestrator's `3100` engine and consumed by the CLI.
- `setupRelayContract` — the **outer** envelope contract served by the relay:
  `session.command({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })`
  and a sealed `session.events` iterator. The relay validates only the envelope;
  the inner payload is AEAD ciphertext. The UI wraps inner calls in the outer
  envelope; the CLI unwraps them and calls the inner contract.

```ts
// packages/contracts/setup/modules/relay/index.ts (shape; report 07 owns it)
export const setupRelayContract = oc.router({
    session: {
        command: /* standard.zod(...).create().path('/command') */,
        events: /* standard.zod(...).list().path('/events')
                   .output(eventIterator(sealedEnvelopeSchema)) */,
    },
})
```

The outer contract also carries `session.create`/`close` and the opaque pairing
calls (`session.describe`/`hello`/`paired`); those are relay lifecycle, not
domain procedures. The relay has no `session.pair` validator and never sees the
claim.

```ts
// packages/contracts/setup/modules/session/index.ts
import { eventIterator, oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const setupSessionContract = oc
    .meta(openapi({ tags: ['SetupSession'], prefix: '/setup/session' }))
    .router({
        snapshot: /* standard.zod(...).list().path('/snapshot') ... */,
        events: /* standard.zod(...).list().path('/events')
                    .output(eventIterator(setupStreamEventSchema)) */,
        update: /* standard.zod(...).create().path('/update') */,
        validate: /* standard.zod(...).create().path('/validate') */,
        apply: /* standard.zod(...).create().path('/apply') */,
        cancel: /* standard.zod(...).create().path('/cancel') */,
        retry: /* standard.zod(...).create().path('/retry') */,
        preflight: /* standard.zod(...).list().path('/preflight') */,
        probeDatabase: /* standard.zod(...).create().path('/probe-database') */,
        destination: /* standard.zod(...).list().path('/destination') */,
        health: /* standard.zod(...).list().path('/health') */,
    })
```

Rules:

- Data schemas live in `packages/contracts/entities/src/entities/setup/`
  (`run.schema.ts`, `preflight.schema.ts` and the existing setup schemas). The UI
  has no local Zod copies of the snapshot, configuration update, validation
  issues or events; it imports 10's `setupSnapshotSchema`,
  `setupConfigurationUpdateSchema`, `setupStreamEventSchema` and
  `sealedSecretSchema`.
- The contract uses `standard` builders and `standardDomainErrorContracts`; no
  hand-built `oc.procedure` with untyped `z.any()`.
- The server side uses `procedure(...)` / `@Implement` in the relay, CLI
  pass-through and orchestrator engine. No `async` handler re-implements Effect
  composition; the CLI side runs through the Effect runtime (report 02).
- Event streams use `eventIterator`/`streamed` (SSE over HTTP) or the oRPC
  WebSocket link when the call genuinely needs bidirectional streaming. The UI
  never uses `EventSource`, `new WebSocket(...)` with `onmessage`, or a
  hand-written SSE parser.
- The oRPC link handles retries/reconnect at the transport level; the UI's
  session hook handles session-level resume (`afterSequence`, `reset: true`,
  snapshot reconciliation) and exposes typed state.

### 5.2 No duplicate setup contract

- `packages/contracts/bff/modules/setup/app.contract.ts` (`setupAppContract`) is
  the legacy orchestrator `/setup/*` surface. It stays during migration for
  `apps/setup`'s legacy adapter, but the new UI imports the inner
  `setupSessionContract` and the outer `setupRelayContract`, never
  `setupAppContract`.
- The new session contract is not a second setup domain contract: it is the
  session/transport view of the same setup entities. It reuses
  `setupStepIdSchema`, `setupStepStatusSchema`, `swarmFoundingSelectionSchema`,
  `swarmJoinSelectionSchema`, `setupManagedWebSelectionSchema` and
  `setupPreflightReportSchema` from `packages/contracts`.
- `setupInitializeInputSchema` stays the CLI/orchestrator input. It is not sent
  over the hosted wire because it embeds the admin password, DB URL and join
  token. The CLI bridge composes it from `setupConfigurationUpdateSchema` +
  unsealed secrets.
- No third `setupContract`; if a capability is missing, add it to the inner
  `setupSessionContract`. The outer `setupRelayContract` is only the envelope;
  it never grows domain procedures.
- Package placement: 05 moves the contract to `packages/contracts/setup`
  (`@deployer/setup-contracts`), with `modules/session` (inner) and
  `modules/relay` (outer). Do not keep a copy under `@deployer/bff-contracts`.

### 5.3 Shared client/server primitives

| Concern         | Use                                                                                                                                            | Do not use                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Typed client    | `createORPCClient` + `ContractRouterClient<typeof setupSessionContract>` (inner) and `ContractRouterClient<typeof setupRelayContract>` (outer) | A generic `fetch` wrapper or a UI `Channel` with raw JSON |
| HTTP link       | `RPCLink` from `@orpc/client/fetch` (hosted outer relay, local relay)                                                                          | Custom SSE `fetch` + `TextDecoder` parser                 |
| WebSocket link  | `RPCLink` from `@orpc/client/websocket`, following `packages/mesh/client/src/websocket-link.ts`                                                | Raw `ws.on('message')` JSON switch                        |
| Envelope codec  | X25519 + HKDF-SHA256 + AES-256-GCM from the existing repo primitives                                                                           | P-256, libsodium, `age`, or a custom JSON envelope        |
| WS server       | `RPCHandler` from `@orpc/server/websocket`, following `packages/mesh/server/src/mesh-websocket.ts`                                             | A hand-rolled upgrade handler                             |
| Contracts       | `standard`, `eventIterator`, `standardDomainErrorContracts` from `@deployer/orpc-utils`                                                        | `oc.procedure` with ad-hoc `z.unknown()`                  |
| Server handlers | `procedure(...)` / `@Implement` / Effect runtime                                                                                               | `async` command bodies that duplicate the runtime         |
| Errors          | `standardDomainErrorContracts` + typed `SETUP_*` codes                                                                                         | Stringly-typed `{ error: string }`                        |

Also excluded: `socket.io`, a custom event bus over the wire, stringly-typed
procedure paths, and a second retry/deadline layer. The oRPC link and the
existing client conventions own retries/deadlines; the UI owns only session
resume and typed error presentation.

### 5.4 What this deletes

- `apps/setup/src/lib/setup/sse.ts` and
  `apps/setup/src/lib/setup/use-setup-stream.ts` from the new UI. The legacy
  adapter can keep a temporary copy only until `SETUP_UI=legacy` is removed; it
  should be replaced by the existing `getInitializeStream` event iterator even
  in legacy mode.
- `packages/configurator-protocol/src/channel.ts` as a UI transport. The package
  may keep schema/type exports; the `Channel`/`createLoopbackChannel` transport
  is not used by the UI. Report 06 decides whether to delete or refactor it.
- Any `EventSource`, `new WebSocket`, or `fetch('/setup/...')` in
  `apps/setup/ui/`. The only transport code is the oRPC link factory and the
  session reconnect hook.

### 5.5 Conflict to record

The new stack-reuse rule is stricter than docs 03/15's "relay routes opaque
frames, version-neutral" model. Under oRPC, the relay knows the **outer**
`setupRelayContract` (`session.command`/sealed `session.events`) and validates
the envelope (`kind`, size, sequence, expiry, nonce); it never sees the inner
`setupSessionContract` payload, which is AEAD ciphertext. It still does not know
what a domain, database or swarm is. The docs should be updated to say "the
relay is envelope-aware but domain-neutral", and the protocol version is
negotiated at `session.create`. This is the one place where this report
recommends amending a canonical doc.

---

## 6. Contracts and schemas

### 6.1 New shared schemas

> This is the original 05 schema proposal. §15 and report 10 supersede it: the UI
> uses 10's `setupSnapshotSchema`/`setupStreamEventSchema` and the existing
> `sealedSecretSchema`; the types below are aliases/projections only, not a second
> definition.

`packages/contracts/entities/src/entities/setup/run.schema.ts` (10) plus the UI
aliases in `session.schema.ts`:

```ts
export interface SetupConfiguration {
    strategy: 'local' | 'remote'
    cluster: {
        policy: 'auto' | 'manager' | 'worker'
        advertiseAddr: string | null
        joinAddrs: string[]
    }
    database: {
        mode: 'managed' | 'existing'
        /** Host + database name only; the URL and password are secrets. */
        host?: string
        name?: string
    }
    account: {
        username: string
        email: string
        // never password
    }
    dashboard: 'managed' | 'api-only'
}

export interface SetupSessionSnapshot {
    sessionId: string
    phase:
        | 'paired'
        | 'editing'
        | 'validating'
        | 'implementing'
        | 'completed'
        | 'failed'
        | 'expired'
    mode: 'first-run' | 'configure'
    revision: number
    configuration: SetupConfiguration | null
    implementation: {
        operationId: string
        revision: number
        state: 'pending' | 'running' | 'done' | 'failed'
        steps: SetupStep[]
    } | null
    preflight: SetupPreflightReport | null
    alreadyConfigured: boolean
    destination: SetupDestination | null
    sealingKey: { keyId: string; publicKey: string } | null // X25519, base64url
    uiVersion: string
    protocolVersion: number
}

/** Alias of 10's `setupStreamEventSchema`; the UI does not define a second event union. */
export type SetupSessionEvent = SetupStreamEvent
```

`SetupCompletionResult` carries the non-secret hand-off:

```ts
/** The same shape as the existing setupPostSetupDestinationSchema. */
export interface SetupDestination {
    kind: 'dashboard' | 'api-console' | 'external'
    url: string
    managedWebEnabled: boolean
}

export interface SetupCompletionResult {
    destination: SetupDestination
    adminEmail?: string
    managedWeb: boolean
    /** Optional phase-2 only; absent in baseline. */
    signInUrl?: string
}
```

`SetupSealedSecret`:

```ts
export interface SetupSealedSecret {
    alg: 'x25519-hkdf-sha256-aes-256-gcm'
    v: 1
    keyId: string
    /** Sender's one-off X25519 public key, 32-byte base64url. */
    ephemeralPublicKey: string
    /** 12-byte base64url AES-GCM nonce. */
    nonce: string
    /** AEAD ciphertext + 16-byte tag, base64url. */
    ciphertext: string
    aad: {
        sessionId: string
        revision: number
        field:
            'admin.password' | 'database.url' | 'join.token' | 'join.meshToken'
        commandId: string
        expiresAt: number
    }
}
```

The primitive is the existing repo path: X25519 + HKDF-SHA256 + AES-256-GCM
(`packages/effect/infra/src/crypto/x25519.ts`,
`apps/api/shared/src/core/modules/secrets/sealed-box.ts`). No libsodium, `age`
or P-256 stack.

### 6.2 oRPC procedures

Inner `setupSessionContract` (orchestrator `3100`; the UI reaches it via the CLI bridge, the relay carries it only as ciphertext):

| Procedure               | Kind           | Input                                      | Output                      | Notes                                                      |
| ----------------------- | -------------- | ------------------------------------------ | --------------------------- | ---------------------------------------------------------- |
| `session.snapshot`      | unary          | `{}`                                       | `SetupSnapshot`             | Engine auth: per-run CLI token; UI goes through the bridge |
| `session.events`        | event iterator | `{ afterSequence?: number }`               | `SetupStreamEvent`          | Snapshot first, then deltas; `reset: true` on overflow     |
| `session.update`        | unary          | `{ revision, commandId, patch, secrets? }` | `SetupSnapshot`             | Revision CAS; sealed/`cli-prompt` secrets                  |
| `session.validate`      | unary          | `{ revision }`                             | `SetupValidationView`       | Node-dependent validation                                  |
| `session.probeDatabase` | unary          | `SetupProbeDbInput`                        | `SetupProbeDbResult`        | SSRF-checked                                               |
| `session.apply`         | unary          | `{ revision, operationId }`                | `SetupSnapshot`             | `SetupRunService.apply`; gate at `installing`/`launching`  |
| `session.cancel`        | unary          | `{ operationId }`                          | `SetupSnapshot`             | Before the gate only                                       |
| `session.retry`         | unary          | `{ operationId }`                          | `SetupSnapshot`             | Phase-aware retry                                          |
| `session.preflight`     | unary          | `{}`                                       | `SetupPreflightReport`      | Read-only                                                  |
| `session.destination`   | unary          | `{}`                                       | `SetupPostSetupDestination` | After success                                              |
| `session.health`        | unary          | `{}`                                       | `SetupSessionHealth`        | Discovery/versions                                         |

Outer `setupRelayContract` (relay, report 07 owns): `session.create`,
`session.close`, `session.command({ sessionId, kind, sequence, expiresAt, nonce,
ciphertext })`, and sealed `session.events`. `session.create` carries
`deploymentVersion`, `uiVersion`, `protocolVersion`, `claimCommitment`,
`cliPublicKey`, `cliNonce`, `keyMac`; it never carries the claim. The relay
returns `sessionId`, `browserUrl` (no fragment), `tunnelUrl`,
`tunnelCredential`, `expiresAt`. The pairing calls `session.describe`,
`session.hello` and `session.paired` are opaque to the relay (report 13); the CLI
verifies the claim and terminal approval, and the relay has no `session.pair`
validator.

### 6.3 Error codes

> This is the original 05 catalog. §15 and report 10 supersede it with the
> `SETUP_*` codes; the UI maps those codes to screens, never to free-text
> messages.

Use `standardDomainErrorContracts` plus these typed domain codes (exact naming
owned by report 06):

| Code                               | HTTP | UI meaning                                             |
| ---------------------------------- | ---- | ------------------------------------------------------ |
| `SETUP_SESSION_NOT_FOUND`          | 404  | Link is wrong or session was destroyed                 |
| `SETUP_SESSION_EXPIRED`            | 410  | Re-run `deployer start`                                |
| `SETUP_PAIRING_FAILED`             | 401  | Link already used or wrong secret                      |
| `SETUP_PAIRING_RATE_LIMITED`       | 429  | Wait; the relay is throttling attempts                 |
| `SETUP_PROTOCOL_MISMATCH`          | 409  | CLI/UI versions incompatible; update one               |
| `SETUP_UI_VERSION_UNAVAILABLE`     | 409  | Relay/host does not have this artifact                 |
| `SETUP_UI_ARTIFACT_UNAVAILABLE`    | 503  | Local image missing the UI bundle                      |
| `SETUP_NODE_ALREADY_CONFIGURED`    | 409  | Show withdrawn/done, not the wizard                    |
| `SETUP_CONFIGURATION_STALE`        | 409  | Draft base revision is older than server; reload/merge |
| `SETUP_VALIDATION_FAILED`          | 422  | Field-level issues; render, do not crash               |
| `SETUP_IMPLEMENTATION_IN_PROGRESS` | 409  | Attach to the running operation, do not start a second |
| `SETUP_SECRET_UNSEAL_FAILED`       | 422  | Re-request the secret; never log it                    |
| `SETUP_CLI_DISCONNECTED`           | 503  | Node is reconnecting; keep the session                 |
| `SETUP_RELAY_UNAVAILABLE`          | 503  | Hosted edge down; retry/backoff                        |
| `SETUP_ORIGIN_REFUSED`             | 403  | Local bridge rejected the browser origin               |
| `SETUP_INTERNAL`                   | 500  | Show the message, offer reconnect/retry                |

The UI maps codes to screens/actions; it never switches on free-text messages.

---

## 7. Module and file layout

```text
apps/setup/
  ui/                                  # Vite SPA (hosted + local, same files)
    index.html
    vite.config.ts
    tsconfig.json
    src/
      main.tsx
      runtime/
        config.ts                      # SetupRuntimeConfig, fetch ./setup-runtime.json
        provider.tsx
      transport/
        channel.ts                     # SetupSessionChannel port
        orpc.ts                        # createChannel(client, sessionId)
        links.ts                       # hosted / local-relay / local-direct / legacy links
        reconnect.ts                   # afterSequence + backoff, no SSE parsing
      session/
        machine.ts                     # presentation reducer (step, draft, attempted)
        selectors.ts                   # deriveScreen(snapshot), revision views
        use-session.ts                 # channel lifecycle, snapshot + events
        use-draft.ts                   # non-secret draft in sessionStorage
        use-secret.ts                  # WebCrypto sealing, memory only
      screens/
        start.tsx
        local-server.tsx
        database.tsx
        account.tsx
        join.tsx
        review.tsx
        progress.tsx
        final-sign-in.tsx
        handoff.tsx
        done.tsx
        withdrawn.tsx
        expired.tsx
      components/                      # moved from apps/setup/src/components/setup
        shell/
        wizard/
        progress/
        preflight/
        status/
      styles/
        globals.css                    # tokens + @source paths for Vite/Tailwind
  public/
    ui/
      v34-1/                           # build output (gitignored)
        index.html
        setup-runtime.json             # local static copy; hosted publishes its own
        manifest.json
        assets/...
  src/                                 # Next local host/shim (migration)
    app/
      page.tsx                         # legacy fallback or redirect to /v34-1/
      setup/[[...path]]/route.ts       # local legacy pipe
      api/auth/[...path]/route.ts      # local auth pipe
      v/[...path]/route.ts             # static UI host + /v<version>/setup-runtime.json
      ui-manifest.json/route.ts        # local UI version manifest for the CLI
    components/                        # legacy Next components until cutover
    lib/
      env.ts                           # existing six keys + optional UI keys
      server/                          # claim, claim-runtime, forward, boot
      setup/                           # legacy adapter + old pure modules
  next.config.ts
  package.json
```

```text
packages/contracts/
  entities/src/entities/setup/
    run.schema.ts                      # 10's SetupSnapshot/status/phase/issues
    preflight.schema.ts                # the one preflight schema
    session.schema.ts                  # UI aliases/projections only
    index.ts                           # re-export
  setup/modules/session/
    index.ts                           # setupSessionContract (inner, /setup/session)
  setup/modules/relay/
    index.ts                           # setupRelayContract (outer envelope; 07 owns relay)
```

```text
packages/configurator-protocol/
  src/
    version.ts                         # PROTOCOL_VERSION (contract version)
    # channel.ts/commands.ts/events.ts: schema/type only if kept; no UI transport
```

```text
apps/cli/src/modules/setup/             # owned by 01/02/08/09; listed for interfaces
  setup.module.ts
  services/setup-client.service.ts     # inner setupSessionContract client
  services/setup-bridge.service.ts     # loopback 127.0.0.1:3010 pass-through
  services/setup-relay-codec.ts        # outer envelope encrypt/decrypt
  services/setup-session.service.ts    # transport session/pairing/token
  setup.errors.ts
```

```text
apps/relay/                            # path owned by report 07
  src/
    relay-router.ts                    # setupRelayContract (outer) only
    ws-server.ts                       # attachMeshWebSocket-style oRPC WS
    http-server.ts                     # browser oRPC + SSE
    artifact-index.ts                  # uiVersion/protocolVersion allowlist
```

`apps/api/tier/orchestrator` keeps its existing setup engine and, during the
transition, the legacy `setupAppContract`; that contract is deleted in report
10's phase 3. The CLI bridge (report 09) adapts the inner
`setupSessionContract` to the engine; this report does not introduce a
UI-specific orchestrator module. That preserves the single setup decision
engine and avoids a second state machine.

Deletions at cutover:

- `packages/ui/src/components/setup/**` and the `SetupWizard` export in
  `packages/ui/src/index.ts:1`.
- `apps/setup/src/lib/setup/sse.ts`, `use-setup-stream.ts`,
  `surface.ts` (phase logic), and the phase-polling hooks.
- `apps/setup/src/components/setup/**` after the new UI is the only UI.
- `apps/setup/src/proxy.ts`, `instrumentation.ts`, `lib/server/*` only after the
  local legacy proxy is retired; until then they are local-only.
- `packages/contracts/bff/modules/setup/app.contract.ts` only after the legacy
  adapter and local `/setup/*` proxy are gone.

---

## 8. Configuration and environment

Exact names and precedence are owned by report 12; this is the UI-side
proposal. All new keys are optional with defaults so the existing compose files
do not need edits.

### 8.1 CLI

| Variable                    | Default                                      | `local` value                               | `production` value        | Notes                                                                                                                       |
| --------------------------- | -------------------------------------------- | ------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_ENV`              | `production`                                 | `local`                                     | `production`              | Report 12 owns                                                                                                              |
| `DEPLOYER_IMAGE_SOURCE`     | `registry`                                   | `local-build`                               | `registry`                | Report 12 owns                                                                                                              |
| `DEPLOYER_SETUP_UI`         | `hosted` in `production`, `local` in `local` | `local`                                     | `hosted`                  | `legacy` for migration                                                                                                      |
| `DEPLOYER_SETUP_UI_URL`     | release manifest                             | `http://setup.<prefix>.deployer.localhost/` | `https://setup.<domain>/` | Override for staging                                                                                                        |
| `DEPLOYER_SETUP_UI_VERSION` | release manifest                             | image manifest                              | release manifest          | Do not override in production                                                                                               |
| `DEPLOYER_SETUP_RELAY_URL`  | release manifest                             | `http://127.0.0.1:8787`                     | `https://setup.<domain>`  | Local relay optional                                                                                                        |
| `DEPLOYER_SESSION_BIND`     | `127.0.0.1:3010`                             | same                                        | unused                    | The one CLI bridge bind value (or a Unix socket). Engine `3100` stays internal; the browser uses `ws://127.0.0.1:3010/rpc`. |

### 8.2 Local setup container (`apps/setup`)

| Variable                    | Default                                                | Meaning                                                       |
| --------------------------- | ------------------------------------------------------ | ------------------------------------------------------------- |
| `SETUP_UI`                  | `legacy` during migration, then `new`                  | Which UI to serve.                                            |
| `SETUP_UI_DIR`              | `public/ui/<version>`                                  | Directory of the baked artifact.                              |
| `SETUP_UI_VERSION`          | build-time from package/release                        | Version directory and manifest.                               |
| `SETUP_SESSION_BRIDGE_URL`  | `ws://127.0.0.1:3010/rpc`                              | Written into `setup-runtime.json`.                            |
| `SETUP_AUTH_PROXY`          | `/api/auth`                                            | Local auto sign-in; empty disables.                           |
| `SETUP_ALLOWED_ORIGINS`     | `http://setup.*.deployer.localhost,http://localhost:*` | CLI bridge origin allowlist (read by the bridge, not the UI). |
| `SETUP_LEGACY_PROXY`        | `1` during migration                                   | Keep `/setup/*` and `/api/auth/*`.                            |
| `SETUP_RUNTIME_CONFIG_PATH` | `/v<version>/setup-runtime.json` (artifact-relative)   | Non-secret runtime doc.                                       |

Existing keys remain unchanged and required for local:
`ORCHESTRATOR_URL`, `SETUP_API_URL`, `SETUP_CLAIM_TOKEN`, `SETUP_PORT`,
`NODE_ENV`, `DEPLOYER_PREFIX` (`apps/setup/src/lib/env.ts:26-52`).

### 8.3 Build-time

| Variable                 | Default              | Meaning                             |
| ------------------------ | -------------------- | ----------------------------------- |
| `SETUP_UI_VERSION`       | `0-0` until release  | Artifact path and `manifest.json`.  |
| `SETUP_PROTOCOL_VERSION` | `PROTOCOL_VERSION`   | Recorded in the artifact manifest.  |
| `SETUP_UI_BASE`          | `./`                 | Relative asset base; path-agnostic. |
| `SETUP_RELEASE_COMMIT`   | `git rev-parse HEAD` | Recorded in the manifest.           |
| `SETUP_UI_SHA256`        | computed after build | Release manifest.                   |

### 8.4 Precedence

1. CLI flag (`--setup-ui`, `--relay`, `--ui-version`) for one run.
2. Environment variable.
3. Production: embedded release manifest.
4. Local: local image manifest (wins over the release manifest for the UI
   version, because the image is what serves the bytes).
5. Compiled defaults.

`DEPLOYER_ENV=production` must never silently consume a `local-build` UI even if
`DEPLOYER_SETUP_UI=local` is absent; the image-source resolver and the UI-mode
resolver both report what they chose, and `deployer status` prints it.

---

## 9. End-to-end flows

### 9.1 Hosted first run (local strategy)

```text
operator        CLI                    relay                  browser                orchestrator
   │             │                       │                       │                       │
   │ deployer start                      │                       │                       │
   ├────────────►│ read node_config      │                       │                       │
   │             │ setupState=missing    │                       │                       │
   │             │ resolve release       │                       │                       │
   │             │ ui=34-1 proto=1       │                       │                       │
   │             ├── session.create ────►│                       │                       │
   │             │◄─ sessionId+browserUrl ─────┤                       │                       │
   │             ├── outbound WSS ──────►│                       │                       │
   │             │   (tunnel credential) │                       │                       │
   │             │ print URL+QR          │                       │                       │
   │             │                       │◄── GET /v34-1/ ───────┤ CDN                   │
   │             │                       │                       │ runtime config        │
   │             │                       │◄── describe/hello ────┤                       │
   │             │                       │── session.paired ────►│                       │
   │             │                       │◄── session.snapshot ──┤                       │
   │             │                       │── snapshot ──────────►│                       │
   │             │                       │◄── session.update ────────────────────────────┤
   │             │◄── command ───────────┤                       │                       │
   │             ├── validate locally ───┼───────────────────────┼──────────────────────►│
   │             │── session.snapshot/validation ─────────────────►│                       │
   │             │                       │◄── session.update (sealed) ───────────────────┤
   │             │◄── sealed secret ─────┤                       │                       │
   │             │   unseal in memory    │                       │                       │
   │             │                       │◄── apply code + session.apply ────────────────┤
   │             ├── drive orchestrator ─┼───────────────────────┼──────────────────────►│
   │             │── session.events ────► relay ── SSE ────────►│ render steps/logs     │
   │             │                       │                       │                       │
   │             │   handover/withdraw   │                       │                       │
   │             │── completed(result) ─►│──────────────────────►│ handoff/dashboard     │
   │             │   boot-existing       │                       │                       │
```

1. `deployer start` reads `node_config`; missing/`not_started` selects the
   configurator.
2. It resolves `deploymentVersion` from its package, `uiVersion` and
   `protocolVersion` from the release manifest.
3. It generates `sessionId`, the claim/pair secret, `cliEphemeralKey` and
   `cliNonce`; it stores only a hash/commitment. It calls the relay's
   `setupRelay.createSession` with the versions, optional `claimCommitment`,
   `cliPublicKey`, `cliNonce` and `keyMac`. The relay rejects an unknown UI
   version or unsupported protocol before creating the session. The relay never
   receives the claim.
4. The CLI opens the outbound oRPC WebSocket tunnel with the tunnel credential;
   it never listens for an inbound connection.
5. It prints the browser URL
   (`/v34-1/#s=…&pair=<claim>&fp=<fingerprint>`) and a QR code, then waits.
6. The browser loads the static artifact from the CDN. The UI reads
   `setup-runtime.json`, parses the fragment, strips `pair`/`fp`, calls
   `session.describe`, verifies `keyMac`, then calls `session.hello` with its
   ephemeral key and `claimProof`.
7. The relay forwards the opaque hello to the CLI. The CLI verifies the claim
   proof and prompts the terminal (IP + fingerprint). On approval it derives the
   E2E key (X25519 + HKDF-SHA256 + AES-256-GCM) and sends `session.paired`. The
   browser verifies it, derives the same key, and discards the claim. The relay
   may issue an HttpOnly `__Host-` routing cookie; it is not a credential.
8. The UI calls `session.snapshot` and renders `start` with the preflight facts.
   Every Continue sends a non-secret configuration update at revision `n`; the
   CLI validates and answers.
9. Secrets are sealed to the CLI's X25519 key (`session.update({ secrets })`,
   `x25519-hkdf-sha256-aes-256-gcm`) or prompted on the CLI terminal; they never
   appear in the non-secret update, an event or a log.
10. Review validates; the CLI prints a short apply code and revision summary
    hash. The UI echoes the code, then the CLI calls `session.apply`. The
    orchestrator's `SetupRunService.apply` drives the existing
    setup/install/handover pipeline (report 10).
11. The relay forwards the event iterator (AEAD envelopes). The UI renders
    `snapshot`/`step`/`log` deltas by `afterSequence` and `reset: true`; it never
    estimates progress.
12. On `implementation.completed`, the UI shows the hand-off destination; the
    operator opens the platform and signs in.
13. The CLI continues the boot-existing path (`02-cli-onboarding.md` §2.3).

### 9.2 Hosted join (remote strategy)

1. `deployer join <url>` or `deployer start` with an existing cluster intent
   creates the same session.
2. The UI chooses "Join an existing cluster" (`strategy: 'remote'`), seals the
   join token in `session.update({ secrets })`, and picks a role.
3. Review, authorize (terminal code), and `session.apply`; the CLI drives the
   swarm join through the orchestrator's existing remote-initialization path.
4. Completion carries the existing cluster's dashboard destination; there is no
   first admin creation and no auto sign-in. The UI goes straight to `handoff`.
5. A remote node usually has `managedWeb: 'api-only'`; the destination is the
   API console, and the UI words the button accordingly.

### 9.3 Browser refresh / restart

1. The browser reloads; the artifact is cached, the runtime config is re-read.
2. The browser may hold the E2E key in memory/`sessionStorage` (short TTL) and
   the non-secret draft; the relay's `__Host-` cookie is a routing ticket only.
3. The UI calls `session.snapshot`; if the phase is `implementing`, it opens
   `session.events({ afterSequence })`.
4. The first event is a snapshot; the UI reconciles revisions and drops events
   with a sequence it already applied. A `reset: true` snapshot replaces the
   step list.
5. If the E2E key is gone (new tab, cleared storage), the old pair link is
   already used. The UI shows "reopen the link printed by `deployer start`"; the
   CLI can mint a fresh claim/pair code without restarting the install.
6. If the page reloads during the ingress swap, the hosted UI is unaffected
   (it is not on the node). The local legacy UI reconnects to the same origin;
   the new local CLI `3010` pass-through never drops (the CLI process is local).

### 9.4 Upgrade / version change

1. A new CLI release embeds a new `release-manifest.json` with a new
   `uiVersion`/`protocolVersion`.
2. Old session URLs still load their old immutable artifact; the relay keeps
   serving them while the session is alive.
3. New sessions use the new pair. If the protocol major changed, the relay
   rejects mixing; the CLI prints "update the CLI/UI together".
4. Local mode reads the image manifest. If the image's UI version is older/newer
   than the CLI's protocol major, the CLI fails before opening a browser.
5. No path silently upgrades or downgrades a running session.

### 9.5 Relay loss / CLI loss / reconnect

```text
relay loss:   browser event iterator errors → UI banner → reopen with afterSequence
              → relay returns snapshot → UI reconciles → continue
CLI loss:     relay marks cli-disconnected → UI "waiting for node"
              → CLI reconnects with the same tunnel credential/session
              → relay resumes events; implementation is NOT restarted
browser loss: implementation continues on the node; browser rejoins later
expiry:       relay closes HTTP/WS with a typed expired reason → UI shows expired
```

### 9.6 Local development (compose + CLI bridge)

1. `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`.
2. The existing compose stack starts `setup-dev` unchanged; it serves the same
   `v34-1/` artifact at `http://setup.deployer.localhost/`.
3. The CLI starts first-run and opens its loopback pass-through
   `ws://127.0.0.1:3010/rpc` (bound by `DEPLOYER_SESSION_BIND`); it prints
   `http://setup.deployer.localhost/#s=…&pair=…&fp=…`.
4. `setup-runtime.json` points the UI at the CLI bridge; the browser runs the
   CLI-minted claim/pair handshake, and the bridge injects the per-run engine
   token when forwarding to `orchestrator:3100/setup/session`.
5. No relay is required. If `--local-relay` is set, the CLI dials a local relay
   and the UI uses the hosted HTTP+SSE adapter instead; the rest is identical.
6. `SETUP_UI=legacy` remains available to compare against the current Next page
   and `/setup/*` proxy.

### 9.7 Legacy local flow (migration)

1. `SETUP_UI=legacy`; `apps/setup` renders the current Next page.
2. `/?claim=…` is exchanged for the HttpOnly cookie by `proxy.ts`.
3. `/setup/*` is forwarded by `route.ts` to `ORCHESTRATOR_URL`; the claim header
   is injected by `forward.ts`; `/setup/stream` is the current SSE stream.
4. The current final sign-in uses `/api/auth/*` on the setup origin.
5. This path is deleted only after the new UI and local bridge pass parity tests.

---

## 10. Failure modes

| Failure                               | Detection                                                              | UI behavior                                                                                                | System behavior                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Request/stream timeout                | oRPC deadline, SSE inactivity, or no `session.health`/heartbeat answer | Show "still working / reconnecting"; keep the last snapshot; never assume failure from one silent interval | CLI keeps the implementation running; event iterator resumes from `afterSequence`; snapshot reconciles |
| Relay unreachable at `session.create` | oRPC transport error                                                   | CLI prints `HOSTED_SETUP_UNAVAILABLE` and the relay URL; no silent fallback                                | Exit non-zero; suggest `--setup-ui=local` explicitly                                                   |
| Relay drops mid-session               | Event iterator throws                                                  | Banner "reconnecting"; keeps last snapshot; disables Apply while disconnected                              | CLI tunnel reconnects with same session; snapshot reconciles                                           |
| CLI drops                             | Relay marks `cli-disconnected`                                         | "Waiting for the node"; read-only; no retry/apply                                                          | Session stays alive until idle/absolute TTL; implementation continues                                  |
| Browser refresh                       | Page load                                                              | `snapshot` first; draft restored; secrets re-prompted                                                      | Session unchanged                                                                                      |
| E2E key / routing cookie lost         | `snapshot` 401 / no key                                                | "Reopen the link printed by `deployer start`"; CLI can mint a new claim/pair code                          | Old claim remains single-use; relay routing cookie is not a credential                                 |
| Ingress swap                          | Local legacy SSE closes; hosted UI unaffected                          | New UI: no visible drop. Legacy: reconnect banner, same URL                                                | Orchestrator retargets; hosted UI is not on the node                                                   |
| Duplicate Apply                       | Two `session.apply` for same/older revision                            | Disable Apply; show "already running"                                                                      | CLI/orchestrator returns `SETUP_RUN_IN_FLIGHT`; no auto-cancel                                         |
| Stale revision                        | `SETUP_REVISION_CONFLICT` or event revision < draft base               | Mark draft stale; show history; require reload/merge                                                       | Engine refuses to apply a stale revision                                                               |
| Version mismatch                      | `SETUP_VERSION_MISMATCH` / UI version unavailable                      | Typed error with both versions; no wizard                                                                  | Relay rejects before pairing; local host refuses to serve                                              |
| Artifact 404                          | Static host 404 or relay `preparing`                                   | "Preparing configurator…" then error; no "latest" fallback                                                 | Release tooling/relay must publish/fix the pinned version                                              |
| Secret unseal failure                 | `SETUP_SECRETS_REQUIRED`                                               | Field-level error; re-enter; never echo the secret                                                         | CLI logs code only, never ciphertext/plaintext                                                         |
| Local bridge origin refused           | `ORIGIN_FORBIDDEN`                                                     | "This browser is not allowed to talk to the local setup bridge"                                            | CLI rejects the WebSocket upgrade; no session created                                                  |
| Node already configured               | Snapshot `configured`                                                  | `withdrawn`/`done`, destination button                                                                     | Orchestrator refuses a second first-run; CLI boots existing                                            |
| Session TTL                           | expired session error                                                  | `expired`; re-run `deployer start`                                                                         | Relay closes; CLI cleanly stops the tunnel                                                             |
| Local image missing UI                | `UI_ARTIFACT_UNAVAILABLE`                                              | CLI error before opening browser                                                                           | Setup container health may still be green; do not serve a blank page                                   |

---

## 11. Security

### 11.1 Threat model

| Threat                     | Mitigation                                                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session hijack             | High-entropy session ID + CLI-minted single-use claim/pair secret + X25519/HKDF/AES-256-GCM E2E key + terminal approval; pairing rate-limited; TTL                                 |
| Session-ID guessing        | Session ID is a public routing handle, not a credential; the CLI gates every command; the relay's cookie is only a routing ticket                                                  |
| Replay                     | Single-use claim; AEAD envelope with `commandId`/`seq`/`revision`; CLI dedupe and sequence check; terminal approval                                                                |
| Cross-version confusion    | Relay validates `(uiVersion, protocolVersion)` at session create; UI/local host fail closed                                                                                        |
| Artifact tampering         | Immutable versioned paths; release manifest SHA-256; SRI where the host supports it; no mutable `latest` for sessions                                                              |
| XSS in the hosted UI       | Strict CSP (`script-src 'self'`, no `unsafe-eval`, no third-party scripts); no `dangerouslySetInnerHTML`; logs rendered as text; no analytics                                      |
| Malicious relay            | Opaque AEAD envelopes; relay sees ciphertext/metadata, never the claim or E2E key; cannot forge a command/event; no route to `/orchestrator/*` or a platform credential            |
| Secret leakage in URL/logs | Claim only in the fragment; `Referrer-Policy: no-referrer`; strip before requests; never log it; E2E key in memory; secrets sealed with X25519/HKDF/AES-GCM or prompted on the CLI |
| CSRF                       | Relay cookie is HttpOnly `__Host-`, SameSite=Lax and only a routing ticket; the E2E key is not a cookie; CSP `form-action 'none'`; same-origin oRPC                                |
| Local bridge SSRF/CSRF     | Bind `127.0.0.1` only; check `Origin`; allowlist setup origins; no auth cookie; per-run token injected by the bridge; rate-limit                                                   |
| Open redirect on done      | Destination comes from the CLI/orchestrator, not from a query parameter; allowlist schemes/hosts if the UI ever constructs it                                                      |
| Supply chain               | Lockfile, pinned release artifact, self-hosted fonts, no CDN scripts, review of `@deployer/ui/dashboard`                                                                           |
| Browser password theft     | Password is sealed to the CLI's ephemeral key; never persisted; never sent in `session.update`; local auto sign-in only when the tab still holds it                                |

### 11.2 What the relay can see

- Session metadata: `sessionId`, timing, versions, phases, IP/ASN, byte counts.
- The envelope `kind`/`seq`/size and, in `structured` mode only, non-secret
  configuration fields (hostnames, role choices, admin email/username).
- Public keys, nonces, HMACs and the optional `claimCommitment`; ciphertext for
  sealed fields or the whole opaque payload.
- It **cannot** see the claim/pair secret, the E2E key, the engine token, or any
  plaintext secret. It cannot forge a command/event (AEAD), reach
  `/orchestrator/*`, Docker, `node_config`, ingress files, migrations or the
  platform API.
- With `DEPLOYER_RELAY_PAYLOAD=opaque` (production default), the whole
  `session.update`/`implementation.*` payload is AEAD-encrypted; the relay
  sees only the envelope metadata. `structured` is the fallback where non-secret
  fields are visible and credential fields are sealed individually.

This is why the hosted UI must never put a secret in a normal configuration
field, even if the relay is "trusted": TLS terminates at the relay, so TLS alone
does not protect a credential from it (`15-configurator.md` §15.7). The
X25519/HKDF/AES-256-GCM E2E layer is what protects it.

### 11.3 Local bridge hardening

- Bind `DEPLOYER_SESSION_BIND=127.0.0.1:3010`, never `0.0.0.0`; the engine's
  `3100` stays internal.
- Reject an `Origin` not in the allowlist; allow `http://setup.*.deployer.localhost`,
  `http://localhost:<port>`, and an explicit dev origin from env. Do not allow
  `*`.
- Use the CLI-minted claim/pair handshake and terminal approval; the bridge
  injects the per-run engine token from `SETUP_SESSION_TOKEN_FILE` when forwarding
  to `3100`. The browser never holds the engine token.
- The bridge is a typed oRPC pass-through: it forwards only the
  `setupSessionContract` procedures to `/setup/session/*`, owns no run state and
  keeps no event buffer.
- Rate-limit pairing attempts per session/IP.
- Do not expose `/orchestrator/*`; the bridge calls only the session router.
- Close the bridge when the session ends; do not leave a loopback RPC surface
  running after `deployer start` exits.

### 11.4 Hosted artifact hardening

- CSP (headers, not only meta):

```text
default-src 'none';
script-src 'self';
style-src 'self';
style-src-attr 'unsafe-inline';
img-src 'self' data:;
font-src 'self';
connect-src 'self' https://setup.<domain> wss://setup.<domain>;
base-uri 'none';
form-action 'none';
frame-ancestors 'none';
object-src 'none';
```

- `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Permissions-Policy` denying camera/mic/geolocation/
  payment.
- No `unsafe-inline` for scripts. Radix-style positioning uses inline `style`
  attributes, so allow `style-src-attr 'unsafe-inline'` (or a nonce if the
  component library supports it); do not loosen `script-src`. Inline style
  values are not user-controlled; log/error text is rendered as text, never as
  HTML.
- No third-party fonts, analytics, error-reporting scripts or tag managers.
- No service worker; no `localStorage` for secrets or session tokens.

---

## 12. Migration and rollout

### 12.1 Phases

| Phase | What ships                                                                                | Flag                                     | What stays                             | Exit gate                                                                                  |
| ----- | ----------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------ |
| 0     | `setupSessionContract`, shared schemas, UI package skeleton, tests; no user-facing change | none                                     | Current app                            | Type-check/test green; no UI route uses the new contract yet                               |
| 1     | New static UI in `apps/setup`, served locally behind the legacy adapter                   | `SETUP_UI=legacy` (default) / `new`      | Compose and Dockerfile unchanged       | Full local first-run via new UI + legacy adapter; parity with current screens              |
| 2     | Direct CLI bridge; new UI default in dev                                                  | `SETUP_UI=new`; `--local-relay` optional | Legacy proxy still available           | Local first-run via direct bridge; refresh/reconnect; secrets sealed                       |
| 3     | Hosted staging: artifact publication, relay, CLI tunnel                                   | `DEPLOYER_SETUP_UI=hosted` opt-in        | Production still local/legacy          | Hosted first-run on staging; version mismatch fails closed                                 |
| 4     | Hosted default in production                                                              | `production` default                     | Local mode for dev/offline             | Hosted first-run on real installs; status reports mode/source                              |
| 5     | Delete legacy UI/proxy from hosted artifact; reduce `apps/setup` to local host/shim       | none                                     | Local compose setup                    | No references to `SetupWizard`, `sse.ts`, `use-setup-stream.ts`; local compose still works |
| 6     | Optional: replace Next shim with a minimal static server                                  | none                                     | Same `start`/port/healthcheck contract | Dockerfile/compose still unchanged; local first-run green                                  |

### 12.2 What is reused, deleted, or kept

| Item                                                                                                                                 | Disposition                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/setup/src/components/setup/{wizard,steps,progress,step-rail,status-screens,preflight}.tsx`                                     | Move to `apps/setup/ui/src/components` and rewrite data wiring; visual design stays                                                                                             |
| `apps/setup/src/components/shell/**`                                                                                                 | Move to `apps/setup/ui/src/components/shell`; `next-themes` is client-only                                                                                                      |
| `apps/setup/src/lib/setup/{machine,validation,draft,tasks,verification,errors}.ts`                                                   | Move to `apps/setup/ui/src/session`; keep pure tests; `tasks.ts` keeps its fold semantics but its input becomes `SetupSessionEvent`/`SetupStep[]` instead of `SetupStreamEvent` |
| `apps/setup/src/lib/setup/{orpc,hooks,use-setup-stream,sse,surface}.ts`                                                              | Replaced by the session channel + oRPC event iterator; legacy adapter keeps a temporary copy                                                                                    |
| `apps/setup/src/lib/setup/{claim,auth,complete,redirect-target}.ts`                                                                  | Claim → pairing client; auth → local-only adapter; complete/redirect → local-only                                                                                               |
| `apps/setup/src/proxy.ts`, `instrumentation.ts`, `lib/server/*`, `app/setup/[[...path]]/route.ts`, `app/api/auth/[...path]/route.ts` | Keep as local-only shim until the legacy path is retired                                                                                                                        |
| `apps/setup/src/app/page.tsx`, `layout.tsx`, `next.config.ts`                                                                        | Keep for the local Next host; not in the hosted artifact                                                                                                                        |
| `packages/ui/src/components/setup/**`, `packages/ui/src/index.ts` export                                                             | Delete after confirming no external consumer; it is a stale second wizard                                                                                                       |
| `packages/contracts/bff/modules/setup/app.contract.ts`                                                                               | Keep for legacy; delete after the local `/setup/*` proxy is gone                                                                                                                |
| `packages/configurator-protocol/src/channel.ts`                                                                                      | Do not use in the UI; report 06 decides delete/refactor                                                                                                                         |
| `packages/contracts/bff/modules/setup/session.contract.ts`                                                                           | New single session wire surface                                                                                                                                                 |

### 12.3 What proves the replacement

- A local first-run completes through the new UI and the direct bridge with the
  **unmodified** `docker-compose.dev.yml` and `Dockerfile.setup.prod`.
- A hosted first-run completes through a real relay + CLI tunnel, including
  refresh, reconnect, ingress swap, duplicate apply and version mismatch.
- `deployer status` prints `Mode`, `UI version (source)` and `Protocol` in both
  modes.
- The hosted artifact contains no `/setup/*` or `/api/auth/*` requests; a static
  server access log shows only the artifact, `setup-runtime.json` and relay
  `/rpc`.
- `rg` proves no `EventSource`, raw `new WebSocket`, `fetch('/setup/`, or custom
  SSE parser in `apps/setup/ui/`.
- `rg` proves no import of `setupAppContract`, `@deployer/orchestrator`, Docker
  clients, `node:fs` or `node_config` in `apps/setup/ui/`.
- The local setup image is the production Dockerfile; the same bytes are served
  at `/v34-1/` locally and published at `/v34-1/` hosted.
- `packages/ui/src/components/setup` deletion leaves the repo type-green and the
  dashboard unaffected.

---

## 13. Acceptance criteria

1. **Hosted static artifact.** `GET /v34-1/` returns the UI from a static host
   with no Node process; `setup-runtime.json` selects the relay; the page makes
   no request to `/setup/*` or `/api/auth/*`.
2. **Same code locally.** The same `v34-1/` files are served by the existing
   `setup` compose service; `setup-runtime.json` selects the local bridge; no
   source fork.
3. **Full first run.** A first-run local strategy completes end to end in both
   modes: start → local-server → database → account → review → progress →
   hand-off → done.
4. **Join.** A remote strategy completes: start → join → review → progress →
   hand-off; no admin account is created; destination is the existing platform.
5. **Refresh/reconnect.** Browser refresh, relay loss, CLI loss and ingress swap
   preserve the session, restore the snapshot, and never restart an
   implementation.
6. **Secrets.** Admin password, DB URL/password and join token never appear in a
   `session.update`, event, log, URL query, `Referer`, `localStorage` or
   relay-visible plaintext.
7. **Versioning.** `deployer version` and `deployer status` report deployment,
   UI and protocol versions and the UI source (`hosted` / `image`). A mismatched
   pair fails closed with a typed error; no fallback.
8. **Ownership.** `apps/setup/ui` has no Docker/engine, `node_config`, ingress,
   migration or `setup_done` code; a static import check enforces it.
9. **Stack.** Every UI wire call is an oRPC procedure/event iterator from the
   inner `setupSessionContract` or the outer `setupRelayContract`; no bespoke
   frames; no custom SSE parser.
10. **Compose compatibility.** The existing `docker-compose*.yml` and
    `Dockerfile.setup.prod` run without edits; `setup` remains a valid,
    unprivileged, healthchecked service in local mode.
11. **Legacy rollback.** `SETUP_UI=legacy` still starts the current wizard and
    completes a local first-run until the cutover phase deletes it.
12. **Security headers.** The hosted artifact serves the CSP/cache headers in
    §3.10 and §11.4; the local bridge rejects disallowed origins and binds
    loopback only.

---

## 14. Open questions

| #   | Question                                                                                                                                          | Recommendation                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Does the relay become contract-aware (oRPC) or stay an opaque frame router? The new stack-reuse rule requires oRPC; docs 03/15 say opaque frames. | **Outer `setupRelayContract`.** The relay exposes `session.command` envelopes and sealed `session.events`; the inner `setupSessionContract` is AEAD ciphertext. It validates the envelope only, never the domain payload. Update 03/15 wording. |
| Q2  | URL scheme: wildcard `v34-1.setup.<domain>` or single-host `/v34-1/`?                                                                             | Single-host path + fragment, as in §3.5; optional wildcard alias if the operator already has wildcard TLS.                                                                                                                                      |
| Q3  | Hosted final sign-in: manual hand-off or one-time sign-in URL?                                                                                    | Manual hand-off in v1. One-time URL only as phase 2, bound to a browser nonce, short TTL, never logged.                                                                                                                                         |
| Q4  | Where does the UI live: `apps/setup/ui` or a new `apps/setup-ui`?                                                                                 | `apps/setup/ui`; it preserves the Dockerfile prune/copy and the compose contract.                                                                                                                                                               |
| Q5  | Protocol version: keep `1` or use the docs' example `4`?                                                                                          | Use an integer `PROTOCOL_VERSION = 1` for the new oRPC contract; the docs' `4` is illustrative. Report 06 owns the final number.                                                                                                                |
| Q6  | Secret sealing: P-256 ECDH + AES-GCM or libsodium sealed box?                                                                                     | **Neither.** Use the existing X25519 + HKDF-SHA256 + AES-256-GCM path (`packages/effect/infra/src/crypto/x25519.ts`, `apps/api/shared/src/core/modules/secrets/sealed-box.ts`); report 13 owns the construction.                                |
| Q7  | Local bridge transport: loopback WSS or HTTP+SSE?                                                                                                 | Loopback WSS/HTTP oRPC at `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or Unix socket); inner `setupSessionContract`. Optional local relay uses the outer envelope.                                                                                  |
| Q8  | Does the mesh panel stay in the wizard?                                                                                                           | Not in hosted mode. Keep it as a local diagnostic or move it to `deployer doctor`/`deployer join`.                                                                                                                                              |
| Q9  | Does `apps/setup` survive cutover?                                                                                                                | Yes, as a minimal local artifact host/legacy shim. Deleting it would break the local compose fallback required by the dual-mode rule.                                                                                                           |
| Q10 | How is `deployer configure` served locally on a configured node, given the gate exits the setup container?                                        | Hosted UI in production; CLI-served static artifact in local mode, or a `SETUP_UI_MODE=configure` that serves the UI without weakening the first-run gate.                                                                                      |
| Q11 | Which claim authority wins in local legacy mode?                                                                                                  | One: either `SETUP_CLAIM_TOKEN` is the value the orchestrator verifies, or the setup app sends the `AUTH_SECRET`-derived value. Do not keep both. Hosted mode uses the CLI-minted claim.                                                        |
| Q12 | Does the UI keep a live database probe?                                                                                                           | Use 10's `session.probeDatabase`; no `setupSession.probe` and no second probe channel.                                                                                                                                                          |

---

## 15. Cross-report reconciliation (05 vs 09/10)

> Report 09 has accepted report 10's positions in its §13, and report 13 owns
> the security envelope (CLI-minted claim, X25519/HKDF/AES-GCM, outer relay
> contract). The "09 original" column below is kept only to show what changed;
> it is not a live disagreement. This section is the merged position: where it
> differs from §1–§14 above, **this section wins**, and the earlier text is the
> original 05 proposal kept for traceability.

### 15.1 Merged decisions

| #   | Topic                                 | 05 original                                                                            | 09 original                                                         | 10 / merged                                                                                                 | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Contract package**                  | `@deployer/bff-contracts/modules/setup/session.contract.ts`                            | `@deployer/orchestrator-contracts/modules/session`                  | new `@deployer/setup-contracts` (`packages/contracts/setup`)                                                | **`@deployer/setup-contracts`.** Setup is a domain shared by UI, CLI, relay and orchestrator; a dedicated package keeps the orchestrator's boot contract small. 05 and 09 change their imports/paths.                                                                                                                                                                                                                                                                                                                      |
| 2   | **Route / procedure names**           | `setupSession.*`, prefix `/setup-session`                                              | `configuratorSessionContract`, `/orchestrator/session/*`            | `setupSessionContract`, `session.*`, prefix `/setup/session`                                                | **`session.*` under `/setup/session/*`.** Use `session.snapshot`, `session.update`, `session.validate`, `session.apply`, `session.cancel`, `session.retry`, `session.events`, `session.preflight`, `session.probeDatabase`, `session.destination`, and `session.health`/discovery. 05's `start`, `provideSecret`, `probe` and `ping` are not separate procedures.                                                                                                                                                          |
| 3   | **Session host**                      | CLI-owned loopback `3010` bridge implements the contract                               | in-process orchestrator module on the existing `3100` host          | orchestrator serves; CLI is transport only                                                                  | **Orchestrator `3100` owns the session API and the run.** The local UI reaches a **CLI-hosted loopback bridge on `3010` (`ws://127.0.0.1:3010/rpc`)**, a typed oRPC pass-through that holds the engine token and adds **no run state and no event buffer**. The setup container does not proxy the new session API.                                                                                                                                                                                                        |
| 4   | **Contract ownership**                | UI-side port / BFF package                                                             | host, discovery, security; contract in orchestrator-contracts       | setup engine/domain owns semantics and schemas                                                              | **10 owns the contract semantics and schemas; 09 owns the host/discovery/security; 05 consumes.** `@deployer/setup-contracts` is the single shared wire surface. 05's `SetupSessionChannel` is a UI adapter, not a contract.                                                                                                                                                                                                                                                                                               |
| 5   | **Relay**                             | typed oRPC, contract-aware/domain-neutral                                              | original opaque frame pipe; 09 §13.5 still says "opaque frame pipe" | outer `setupRelayContract`; inner `setupSessionContract` is ciphertext                                      | **Outer envelope contract.** The relay exposes `setupRelayContract.session.command({sessionId, kind, sequence, expiresAt, nonce, ciphertext})` and a sealed `session.events` iterator. It validates only the envelope (`kind`, size, sequence, expiry, nonce); the inner `setupSessionContract` payload is AEAD ciphertext. The CLI decrypts and calls the inner contract on `3100`. 09/10's "relay forwards `session.*`" wording is superseded; the relay is an oRPC peer on the outer contract, not the domain contract. |
| 6   | **Snapshot / event / config schemas** | `SetupSessionSnapshot`, `SetupSessionEvent`, `SetupConfiguration`, `SetupSealedSecret` | `sessionSnapshotSchema`, `sessionEventSchema`                       | `setupSnapshotSchema`, `setupStreamEventSchema`, `setupConfigurationUpdateSchema`, `sealedSecretSchema`     | **10's schemas.** 05's types become projections/aliases, not new definitions. The engine wire uses `runId` (not `sessionId`); the relay/transport session id stays separate. The UI consumes the inner `session.events` (decrypted from the outer sealed iterator) with `afterSequence`/`reset: true`; it owns no replay buffer.                                                                                                                                                                                           |
| 7   | **Local session token**               | browser pair token / local bridge pair                                                 | engine-issued session token from `openSession`                      | CLI-generated per-run token in `SETUP_SESSION_TOKEN_FILE`; engine verifies it; claim/bootstrap transitional | **CLI-generated per-run token.** The browser's claim/E2E credential is transport-only; the engine token is held by the CLI bridge and never reaches the browser. In local mode the `3010` pass-through injects it; in hosted mode the CLI tunnel injects it. 09 has dropped `openSession`/the session registry from the target.                                                                                                                                                                                            |
| 8   | **Apply / retry**                     | `implementation.start` to the CLI bridge                                               | `apply` calls `SetupGateService.open`                               | `SetupRunService.apply`, gate latch at `installing`/`launching`, phase-aware retry                          | **`SetupRunService.apply`.** The gate opens at `installing`/`launching` (compose immediately, swarm after the cluster is active). 05's `start` becomes `session.apply`; retry is `session.retry` from `failedPhase`.                                                                                                                                                                                                                                                                                                       |
| 9   | **Run journal / replay**              | CLI bridge event buffer                                                                | JSON ledger at `SESSION_LEDGER_PATH`                                | SQLite `setup_run`/`setup_run_step` + bounded event buffer                                                  | **SQLite `setup_run`/`setup_run_step`.** The run state is transactional with `node_config`; 09 has dropped the JSON ledger from the target. 05's UI renders the snapshot and `session.events`, not its own timeline.                                                                                                                                                                                                                                                                                                       |
| 10  | **Configure**                         | hosted UI or CLI static, CLI-served                                                    | read-only session; `RECONFIGURE_NOT_IMPLEMENTED`                    | not in the state machine; `succeeded` terminal except host reset                                            | **Read-only stopgap.** A configured node gets a read-only/preview session; `apply` is refused with `RECONFIGURE_NOT_IMPLEMENTED`. Do not fake `open()`.                                                                                                                                                                                                                                                                                                                                                                    |
| 11  | **Local UI path**                     | browser → CLI `3010` bridge → contract                                                 | local UI may call the session API with a claim                      | local UI reaches the engine through the CLI bridge                                                          | **Browser → setup container static UI → CLI `3010` pass-through → orchestrator `3100`.** The setup container serves only the artifact and the legacy `/setup/*` proxy; it never holds the engine token.                                                                                                                                                                                                                                                                                                                    |
| 12  | **Hosted claim / pairing**            | relay returns `pairSecret`; browser token in `sessionStorage`                          | engine token; claim                                                 | CLI-generated 256-bit claim; relay only commitment/hash; X25519/HKDF/AES-GCM; terminal approval             | **13's model.** The CLI generates the claim, puts it in `#pair=...`, and sends only `claimCommitment`, `cliPublicKey`, `cliNonce` and `keyMac` to the relay. The relay never issues/learns the claim and has no `session.pair` validator; it may see a commitment for abuse control. The browser verifies `keyMac`, proves the claim in `session.hello`, and the CLI approves on the terminal.                                                                                                                             |
| 13  | **Bridge bind**                       | `DEPLOYER_SESSION_PORT` (old name)                                                     | engine `3100`                                                       | per-run token file                                                                                          | **`DEPLOYER_SESSION_BIND=127.0.0.1:3010`** (or a Unix socket), one value. The engine `3100` stays internal; the browser uses `ws://127.0.0.1:3010/rpc`.                                                                                                                                                                                                                                                                                                                                                                    |
| 14  | **Apply authorization**               | review → progress                                                                      | apply                                                               | `SetupRunService.apply`                                                                                     | **13's terminal apply code.** The CLI prints a short code + revision summary hash; the UI echoes it. No `session.apply` without the echo (or an explicit `--yes`).                                                                                                                                                                                                                                                                                                                                                         |
| 15  | **Browser credential**                | relay-issued bearer in `sessionStorage`                                                | engine token                                                        | CLI per-run token                                                                                           | **13's model.** The relay cookie is HttpOnly `__Host-` and only a routing ticket; the E2E key is in memory/short `sessionStorage`; the engine token is held by the CLI only.                                                                                                                                                                                                                                                                                                                                               |

### 15.2 What report 05 changes

- **Contract import:** `@deployer/setup-contracts` / `setupSessionContract`, not
  `@deployer/bff-contracts` and not a local session schema.
- **Route:** `/setup/session/*` with `session.*` procedure names for the inner
  contract. The hosted relay exposes the **outer** `setupRelayContract`, not the
  inner procedures.
- **Hosted transport:** the UI wraps inner commands in
  `setupRelayContract.session.command({ sessionId, kind, sequence, expiresAt,
nonce, ciphertext })` and consumes the sealed `session.events` iterator. The
  relay validates only the envelope; the inner `setupSessionContract` payload is
  AEAD ciphertext. The CLI decrypts, calls `3100`, encrypts the events back.
- **Claim/pairing:** the CLI generates a 256-bit claim/pair secret and puts it in
  `#pair=...`; it sends only `claimCommitment`, `cliPublicKey`, `cliNonce` and
  `keyMac` to the relay. The relay never issues or learns the claim and has no
  `session.pair` validator. The browser verifies `keyMac`, proves the claim in
  `session.hello`, and the CLI approves on the terminal.
- **Crypto:** X25519 + HKDF-SHA256 + AES-256-GCM from
  `packages/effect/infra/src/crypto/x25519.ts` +
  `apps/api/shared/src/core/modules/secrets/sealed-box.ts`; no P-256, libsodium
  or `age`.
- **Port:** the engine API is the orchestrator's existing `3100`; the local UI
  bridge is `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or a Unix socket), one value.
  It is a typed oRPC pass-through that holds the per-run engine token and adds no
  run state/event buffer. It is not a second session API.
- **Token:** the CLI generates a per-run token in `SETUP_SESSION_TOKEN_FILE`;
  the `3010` bridge injects it on every call to `3100`. The browser's E2E key is
  separate; the engine token never reaches the browser.
- **Schemas:** `SetupSessionSnapshot`, `SetupSessionEvent`, `SetupConfiguration`
  and `SetupSealedSecret` become projections/aliases of 10's
  `setupSnapshotSchema`, `setupStreamEventSchema`,
  `setupConfigurationUpdateSchema` and `sealedSecretSchema`; delete the duplicate
  definitions in §6. Use `runId` on the engine wire and `afterSequence`/`reset:
true` for replay.
- **Procedures:** drop `provideSecret`, `start`, `ping` and `probe`. Secrets
  travel in `session.update({ secrets })` as `sealedSecretSchema` or a
  `cli-prompt` marker; `start` becomes `apply`; `probe` becomes `probeDatabase`;
  `ping` becomes `health`.
- **Secrets:** the UI seals to the CLI X25519 key (or asks the CLI to prompt);
  the `3010` pass-through unseals/forwards over loopback. No plaintext crosses
  the relay, and the browser never holds the engine token.
- **Apply authorization:** add an `authorize` step; the CLI prints a short code
  and revision summary hash, the UI echoes it, and only then does the CLI call
  `session.apply` (unless the operator explicitly uses `--yes`).
- **Screen map:** review → `authorize` → `session.apply`; progress →
  `session.events`; database → `session.probeDatabase`; account/join secrets →
  `session.update`; done → `session.destination`/snapshot. Use 10's `SETUP_*`
  error codes.
- **Local host:** the setup container remains the static UI host and the legacy
  `/setup/*` proxy during migration; it does not proxy the new session API.
  `/api/auth/*` stays a transitional local-only shim.
- **Earlier text:** update §3.4/§3.6/§8.1/§9.6 and C7 to this position; the
  `3010` listener is a pass-through, not the session API.

### 15.3 What reports 09 and 10 must change

**09.** It has accepted 10's positions; the remaining work is editorial
alignment, not a new design.

- Make §13 authoritative and remove the superseded `openSession`/session
  registry/engine-issued token/JSON ledger from §3–§9.
- Change `/orchestrator/session/*` to `/setup/session/*` and import
  `@deployer/setup-contracts`.
- Replace the stale §13.5 "opaque frame pipe" sentence with the outer
  `setupRelayContract` model: `session.command` envelopes and sealed
  `session.events`; the inner `setupSessionContract` is ciphertext.
- Keep the host/process model (existing `3100`), discovery, security, event
  iterator and CLI adapter. Document the `3010` pass-through as the local
  browser's token-injecting transport, not a second API.

**10.** It owns the merged contract; keep the positions and close the UI-facing
gaps.

- Keep `@deployer/setup-contracts` and `/setup/session/*`; make
  `setupSessionContract` the inner contract and publish `setupRelayContract` as
  the outer envelope.
- Include the UI-needed inner procedures: `session.health`/discovery,
  `snapshot`, `events`, `update`, `validate`, `apply`, `cancel`, `retry`,
  `preflight`, `probeDatabase`, `destination`.
- Keep `session.update` secrets sealed/`cli-prompt`; the UI never sends plaintext
  in hosted mode. Define `afterSequence`/`reset: true` and `runId` on the inner
  wire.
- Adopt 13's pairing/crypto: CLI-generated claim, relay commitment only, no
  `session.pair` validator, X25519/HKDF/AES-GCM, terminal approval and apply code.
- Confirm the setup container is a static host, not a session proxy. Document
  `DEPLOYER_SESSION_BIND=127.0.0.1:3010` and the per-run token file.

### 15.4 What survives from 05's Vite/React local shim

| Survives                                                                              | Changes                                                                                                                                                                                           | Drops                                                                                                       |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| The Vite/React artifact, `apps/setup/ui`, hosted CDN/versioning/CSP/cache             | Contract import/route/names; snapshot/event/config types become 10's                                                                                                                              | The CLI-owned run state and engine at `3010`                                                                |
| Runtime config + `SetupSessionChannel` as a UI port                                   | Methods map to `snapshot`/`events`/`update`/`validate`/`apply`/`cancel`/`retry`/`preflight`/`probeDatabase`/`destination`/`health`; hosted transport wraps them in `setupRelayContract` envelopes | `setupSession.*`, the `/setup-session` prefix, `provideSecret`                                              |
| Screens/screen map, progress/log rendering, hosted pairing, hosted hand-off           | `start` → `apply`; `probe` → `probeDatabase`; `ping` → `health`; errors → 10's `SETUP_*`; `runId`; `afterSequence`/`reset`; add `authorize`                                                       | A separate `SetupConfiguration`/snapshot/event schema; relay-issued `pairSecret`; relay-side `session.pair` |
| `apps/setup` local static host; legacy `/setup/*` proxy; compose/Dockerfile unchanged | Local browser path: setup container serves the UI, CLI `3010` pass-through injects the token to `3100`; claim is CLI-minted                                                                       | The setup-container session proxy (it must not hold the engine token); P-256/libsodium crypto               |
| Local `/api/auth/*` auto sign-in as a transitional shim                               | It is deleted with the legacy proxy in phase 3                                                                                                                                                    | Browser direct access to `3100`; browser-held engine token; relay-visible claim                             |

### 15.5 Net topology

```text
hosted:
  browser ──outer setupRelayContract (AEAD envelope)──► relay
                                                         │  session.command / sealed session.events
                                                         ▼
  CLI ──decrypt/encrypt──► inner setupSessionContract ──HTTP oRPC──► orchestrator :3100 /setup/session/*
                                                                     → setup engine

local:
  setup container :3016 ── static UI + legacy /setup/* only
  browser ──inner setupSessionContract──► CLI :3010 pass-through ──HTTP oRPC──► orchestrator :3100 /setup/session/*
                                  (holds the per-run engine token; no run state/event buffer)
```

The CLI is the only engine client in both modes. The relay is an oRPC peer on the
**outer** `setupRelayContract`; it validates only the envelope and never sees the
inner payload. The local `3010` pass-through carries the **inner** contract and
holds the per-run token. Neither owns the setup run; the orchestrator remains the
only setup decision engine.

---

## 16. References

### Canonical docs

- `docs/architecture/cli-online/00-shared-brief.md` — mission, deployment modes,
  stack reuse and transport, hard constraints, report format.
- `docs/architecture/15-configurator.md` — §15.1 split, §15.2 topology, §15.3
  session lifecycle, §15.4 pairing, §15.5 capabilities, §15.6 versions, §15.7
  secrets, §15.8 protocol of record, §15.9 what setup is.
- `docs/architecture/03-configurator-protocol.md` — §3.1 shape, §3.2 relay,
  §3.3 versions, §3.4 session creation, §3.5 messages, §3.6 revisions, §3.7
  delivery, §3.8 snapshot/stream, §3.9 lifecycle, §3.10 capabilities, §3.11
  artifacts, §3.12 threat model.
- `docs/architecture/02-cli-onboarding.md` — §2.1 principle, §2.2 status, §2.3
  start, §2.4 first run, §2.5 stop, §2.6 surface, §2.7 deletions.
- `docs/architecture/11-cli-as-a-client.md` — §11.1 two modes, §11.2 auth,
  §11.3 commands, §11.4 configure, §11.7 what the CLI does not do.
- `docs/architecture/01-lifecycle-and-ownership.md` — ownership boundaries.
- `docs/architecture/08-boot-sequences.md` — first-run/boot ordering.
- `docs/architecture/13-readiness-and-preflight.md` — preflight/gate semantics.
- `docs/architecture/14-orchestrator.md` — orchestrator ownership.
- Related reports: `06-configurator-protocol.md`, `07-relay-service.md`,
  `08-cli-tunnel-client.md`, `09-orchestrator-session-api.md`,
  `10-setup-decision-engine.md`, `11-versioning-artifacts-registry.md`,
  `12-local-dev-env.md`, `13-security-secrets.md`, `14-migration-rollout.md`.

### Current UI and server

- `apps/setup/AGENTS.md` — what the app is, must-never list, env rules.
- `apps/setup/README.md` — flow, routes, claim, gate, environment.
- `apps/setup/src/proxy.ts:24-81` — claim edge.
- `apps/setup/src/app/setup/[[...path]]/route.ts:22-45` — `/setup/*` pipe.
- `apps/setup/src/app/api/auth/[...path]/route.ts:22-39` — `/api/auth/*` pipe.
- `apps/setup/src/lib/server/forward.ts:57-150` — streaming forward.
- `apps/setup/src/lib/server/claim.ts:46-233` — pure claim decisions.
- `apps/setup/src/lib/server/claim-runtime.ts:32-53` — claim token runtime.
- `apps/setup/src/lib/server/boot.ts:21-58` — gate/exit 0.
- `apps/setup/src/instrumentation.ts:7-14` — boot hook.
- `apps/setup/src/lib/env.ts:26-52` — six env keys.
- `apps/setup/src/lib/setup/orpc.ts:22-63` — legacy oRPC client.
- `apps/setup/src/lib/setup/use-setup-stream.ts:99-243` — custom SSE loop.
- `apps/setup/src/lib/setup/sse.ts:26-147` — custom SSE parser.
- `apps/setup/src/lib/setup/hooks.ts:38-112` — state/phase polling.
- `apps/setup/src/lib/setup/surface.ts:53-63`, `:108-127` — phase/surface logic.
- `apps/setup/src/lib/setup/machine.ts:31-74`, `:86-129`, `:192-226` — reducer,
  step guards, trigger payload.
- `apps/setup/src/lib/setup/draft.ts:13-133` — non-secret draft.
- `apps/setup/src/lib/setup/tasks.ts:119-199`, `:220-226` — task fold.
- `apps/setup/src/lib/setup/verification.ts:170-205` — final verification.
- `apps/setup/src/components/setup/setup-app.tsx:55-320` — current surface.
- `apps/setup/src/components/setup/wizard.tsx:57-84`, `:139-158` — wizard.
- `apps/setup/src/components/setup/steps.tsx:49-97`, `:177-215`, `:226-367`,
  `:391-496`, `:498-566`, `:636-688` — screens.
- `apps/setup/src/components/setup/running-screen.tsx:76-241`, `:394-423` —
  progress and final sign-in.
- `apps/setup/src/components/setup/status-screens.tsx:123-205` — done screen.
- `apps/setup/package.json:6-16` — scripts.
- `apps/setup/next.config.ts:40-45`, `:71-88` — no rewrites, headers.

### Contracts and packages

- `packages/contracts/bff/modules/setup/app.contract.ts:161-381` — legacy
  `setupAppContract`.
- `packages/contracts/bff/modules/setup/index.ts:1-200` — `setupContract` and
  re-exports.
- `packages/contracts/bff/modules/setup/preflight.schema.ts` — preflight report.
- `packages/contracts/entities/src/entities/setup/index.ts:9-88`, `:122-182`,
  `:186-328` — setup states, initialize input, stream events.
- `packages/configurator-protocol/src/channel.ts:4-9` — legacy `Channel`.
- `packages/configurator-protocol/src/commands.ts` — legacy commands.
- `packages/configurator-protocol/src/events.ts` — legacy events.
- `packages/configurator-protocol/src/version.ts:1` — `PROTOCOL_VERSION = 1`.
- `packages/effect/infra/src/crypto/x25519.ts` — X25519/HKDF/AES-GCM primitives.
- `apps/api/shared/src/core/modules/secrets/sealed-box.ts` — the existing
  sealed-box envelope pattern.
- `packages/transport/orpc/src/standard/index.ts:66` — `standard` export.
- `packages/transport/orpc/src/standard-errors.ts:208` —
  `standardDomainErrorContracts`.
- `packages/contracts/node-agent/mesh/relay/call.ts:84` — `eventIterator` usage.
- `packages/mesh/server/src/mesh-websocket.ts` — oRPC `RPCHandler` over
  WebSocket.
- `packages/mesh/client/src/websocket-link.ts` — oRPC `RPCLink` over WebSocket.
- `packages/ui/src/index.ts:1` — stale `SetupWizard` export.
- `packages/ui/src/components/setup/setup-wizard.tsx` — stale second wizard.

### Orchestrator and compose

- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts:275-320`,
  `:329-340`, `:408-413` — trigger, claim, stream.
- `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts:44-84`
  — session start/withdraw.
- `apps/api/tier/orchestrator/src/modules/setup-handover/services/ingress-handover.service.ts:292-303`,
  `:340-420` — setup self-route and done-page rewrite.
- `apps/api/tier/orchestrator/src/modules/setup-health/setup-health.controller.ts:44-77`
  — `/setup/health` and `/setup/state`.
- `apps/api/shared/src/core/modules/setup/setup-claim.ts:43-58` — derived claim.
- `scripts/install.sh:250-260` — `AUTH_SECRET`/`SETUP_CLAIM_TOKEN` generation
  (the two values C6 says must agree).
- `infra/docker/compose/common/setup/docker-compose.config.prod.yml:14-56`.
- `infra/docker/compose/common/setup/docker-compose.config.dev.yml:11-62`.
- `infra/docker/compose/docker-compose.prod.yml:349-372`.
- `infra/docker/compose/docker-compose.dev.yml:148-169`.
- `infra/docker/builder/setup/Dockerfile.setup.prod:284-355`.
- `infra/docker/builder/AGENTS.md` — prod/dev image architecture, prune, copy
  constraints.
