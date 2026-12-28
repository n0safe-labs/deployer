# setup — split-service setup surface

## What lives here

`SetupController` keeps the existing `setupContract` wire surface compatible with
the setup app and the orchestrator's handover, without opening a database:

| Wire route                                              | Procedure (`setupContract` in `@deployer/bff-contracts`) | Owner at BFF                                                                   |
| ------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /setup/state`, `GET /setup/node-status`            | `getState`, `getNodeStatus`                              | Delegates to orchestrator `setupAppContract` (answered locally there)          |
| `POST /setup/probe/database`                            | `probeDatabase`                                          | Projection setup-state checks + orchestrator platform internal `probeDatabase` |
| `POST /setup/trigger`                                   | `triggerInitialize`                                      | Projection setup-state check, accepted locally (orchestrator owns the run)     |
| `GET /setup/stream` (SSE)                               | `getInitializeStream`                                    | Heartbeat-only (orchestrator serves the real stream directly)                  |
| `GET /setup/post-setup/hints`                           | `listPostSetupHints`                                     | Local constant (avoids bouncing the orchestrator's forward)                    |
| `POST /setup/post-setup/hints/dismiss`                  | `dismissPostSetupHint`                                   | Delegates to orchestrator `setupAppContract` (answered locally there)          |
| `GET /setup/post-setup/destination`                     | `getPostSetupDestination`                                | Local DB-free `PostSetupDestinationService` over remote platform config        |
| `GET /setup/post-setup/verification` (+ `/stream`, SSE) | `getPostSetupVerification(Stream)`                       | Local DB-free `PostSetupVerificationService`                                   |
| `GET /setup/done`                                       | plain HTML page (`setup-done.page.ts`) — stays local     | Local plain page                                                               |

`GET /setup/preflight` is not served here.

## Why BFF keeps the forwarded half local

The orchestrator setup app owns onboarding (state, gate, handover) and forwards
full-API setup procedures (`probe/database`, `post-setup/*`) to `SETUP_API_URL`.
Delegating those same procedures back to the orchestrator setup app would bounce.
BFF therefore keeps them local but DB-free: setup mutability/SSRF checks read the
agent node-secrets projection, platform config reads use the signed orchestrator
platform internal contract, and the stream is heartbeat-only because the
orchestrator serves the real setup stream directly. BFF has no `InitializationService`,
`CoreInitializationModule`, `CorePlatformIngressModule`, `DatabaseModule`, or DB
runtime imports. `/setup/done` remains a local plain HTML page.

All procedures are `accessPublic` (the wizard runs before any account exists); `/setup/done`
is a plain public route (no session, no data).
