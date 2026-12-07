# 19 — Hosted Setup End-to-End

The hosted setup path has one test with no stand-ins in the middle:

```
real setup UI (built Vite artifact)
  → real relay (Nest, OpenAPI + WSS tunnel)
  → real CLI tunnel (TunnelService + TunnelSocketService)
  → fake setup engine (oRPC setupSessionContract over HTTP)
```

The only fake is the engine behind `setupSessionContract`: it returns a valid
draft snapshot, draft and preflight. Everything the operator path relies on is
real: the browser's WebCrypto key exchange, the relay's cookie handshake and
sequence ring, the WebSocket `RPCHandler`, the CLI's pairing proof and
request/response correlation, and the UI's sealed commands.

## Run it

```bash
bunx playwright install chromium        # once per machine
bun --cwd packages/e2e-hosted run test
```

The package's `pretest` builds `apps/setup/ui` first. The test allocates two
loopback ports, boots the relay on one and serves the artifact + a hosted
`setup-runtime.json` on the other, then opens a headless Chromium at the CLI's
pairing URL with the `#s/#pair/#fp` fragment.

## What it asserts

- `session.describe` + `session.hello` complete and the relay accepts the
  browser routing cookie.
- The browser receives the sealed `{type:'paired'}` event.
- Concurrent initial `snapshot`/`draft`/`preflight` calls are sealed, routed
  through the tunnel, opened by the CLI, dispatched to the engine, sealed back
  and correlated by `requestId`.
- The configurator reaches the wizard, so the browser channel is usable, not
  just connected.
- A reload to `/s/<id>` without the fragment resumes the same paired session
  from IndexedDB instead of asking for the link secret again.
- A browser that has only the short code opens `/s/<id>`, enters the code, and
  reaches the same wizard through the sealed `pairing.code` fallback.
- The engine saw at least one call for each of snapshot, draft and preflight.
- A third test boots the **real orchestrator setup engine** natively (temp
  SQLite, `ORCHESTRATOR_RUNS_PLATFORM=false`) and drives the same browser path
  through it. It accepts either the wizard or the real preflight-blocked screen
  (a native test process may not reach the host's Docker socket), which proves
  snapshot/draft/preflight/sealed commands against the real engine without
  requiring a full Compose install.

The test host is deliberately the production shape: the artifact is served
under `/s/`, so `base: './'` assets resolve to `/s/assets/*`, and
`/s/setup-runtime.json` is served next to the page. A host that serves
`index.html` at `/s/<id>` without those two paths produces a MIME error on the
first module load; the test caught exactly that.

## CI

`.github/workflows/ci.yml` runs it in the `hosted-setup-e2e` job on every PR
after installing Chromium. A broken E2E codec, tunnel route, relay handshake or
UI transport fails there, not only in a manual smoke test.
