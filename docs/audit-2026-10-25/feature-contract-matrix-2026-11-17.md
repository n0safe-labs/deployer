# Feature ↔ Contract Consistency Matrix — 2026-11-17

**Scope:** `packages/contracts/**` (the promise), `apps/api/tier/{bff,project,fleet,runtime}/src` (what is served), `apps/web/src` (what is called).
**Method:** enumerated every contract router leaf by parsing the routers (409 procedures across the priority areas); read every controller's Nest route metadata (`@Implement` applies it); compared both directions; then checked web call sites (`orpc.<ns>.<proc>`), authz middleware per procedure, error declarations, and the feature-status docs.
**Reproduce:** `bun --bun vitest run src/contract-surface.spec.ts` in each service, `bun --bun vitest run src/orpc/http-surface.spec.ts` in the BFF, plus `bun --bun scripts/check-contract-errors.ts` and `bun --bun scripts/check-service-surface-parity.ts`.

Verdict: **the composed surface is consistent in four places and drifts in five.** The drift is not "a field renamed" — it is whole procedures advertised and not answered, and one namespace that nothing mounts.

---

## 1. Matrix

`contract` = procedures in the owning contract package. `served` = a controller binds the route. `mounted` = reachable through the BFF (`serviceSurface()` / BFF-owned routers). `web` = at least one `orpc.<ns>.*` call in `apps/web`.

| Area | Contract | Served | Mounted | Web | Verdict |
|---|---:|:--:|:--:|:--:|---|
| Deployment | 53 | ✅ | ✅ | ✅ | consistent |
| Docker | 41 | ✅ | ✅ | ✅ | consistent |
| Database (managed) | 13 | ✅ | ❌ | ❌ | served, not published |
| Project | 47 | ✅ | ✅ | ✅ | consistent |
| Service (+ preview topology) | 19 | ✅ | ✅ | ✅ | consistent |
| Domain | 13 | ✅ | ✅ | ✅ | consistent (route collisions: see `route-collisions.spec.ts`) |
| Cluster | 27 | ✅ | ✅ | ✅ | consistent |
| Nodes | 11 | ✅ | ✅ | ✅ | consistent |
| Providers (code/dns) | 38 | ✅ | ✅ | ✅ | consistent |
| ProviderSchema | 8 | ✅ | ✅ | ✅ | consistent |
| Reachability | 17 | ✅ | ✅ | ✅ | consistent |
| Mesh | 16 (14 + 2 enrollment) | ⚠️ 8 missing | ❌ enrollment | ✅ (6 of 14) | **drift** |
| Event sync | 3 | ❌ | ❌ | ❌ | **contract-only** |
| Secrets | 4 | ✅ | ✅ | ✅ | consistent |
| Platform | 10 | ✅ | ✅ | ✅ | consistent |
| Preview envs | 3 | ✅ | ❌ | ❌ | served, not published |
| User | 15 | ✅ | ✅ | ✅ | consistent |
| Roles | 4 | ✅ | ✅ | ✅ | consistent |
| Approval | 5 | ✅ | ✅ | ✅ | consistent |
| Audit | 2 | ✅ | ✅ | ✅ | consistent |
| Step-up | 2 | ✅ | ✅ | ✅ | consistent |
| Invitations | 4 | ✅ | ❌ | ❌ | served, not published |
| Notifications (push + channels) | 11 | ✅ | ✅ | ✅ | consistent (path doubled — §3.5) |
| Health | 2 | ✅ | ✅ | ✅ | consistent |
| Templates | 18 | ✅ (svc-project) | ⚠️ mounted, no BFF handler | ❌ | **drift** |
| BFF screens | 7 | ✅ (after fix) | ✅ | ✅ | **fixed** |
| Console | 6 | ✅ | ✅ | ❌ | consistent |
| Setup | 10 | ✅ | ✅ | ✅ (setup app) | consistent |

---

## 2. Mismatches found, and what was done

| # | Class | Finding | Action |
|---|---|---|---|
| 1 | **served ≠ contract** | `OrchestrationController` bound the *standalone* `bff*OverviewContract` consts, so the `/bff` prefix that `bffOrchestrationContract` carries was never applied: the contract (and the browser, which computes the URL from the composed router) addresses `GET /bff/dashboard/overview`, the server registered `GET /dashboard/overview`. All 7 screen procedures — dashboard, projects list, project detail, service detail, analytics, account, fleet — answered `404`. | **Fixed** (contract-level binding): the controller now binds `bffOrchestrationContract.<key>`. Verified by `http-surface.spec.ts`. |
| 2 | **mounted, not served** | `template.*` (18 procedures) is in the BFF's public `appContract` but the BFF has **no** delegation controller for it: `scripts/gen-bff-delegation.py` has no `template` TARGET and `serviceSurface()` does not list it. `svc-project` *does* implement it (`modules/template/controllers/template.controller.ts`), so the procedures exist — they are simply unreachable through the public API. | **Marked** — pinned as `KNOWN_UNSERVED` in `http-surface.spec.ts`; linked to `FEAT-001` (`roadmap/features.md`), whose "zero controllers implement it" wording is now stale (controller service and repo exist; the BFF leg does not). |
| 3 | **mounted, not served** | `mesh.ping`, `mesh.getNodeMetrics`, `mesh.listEventStreams`, `mesh.findEventStreamById`, `mesh.subscribeEventStream`, `mesh.getNodeConfig`, `mesh.updateNodeConfig`, `mesh.testNodeConfigDb` — the BFF's generated `mesh.delegation.ts` proxies all 14, but `svc-fleet` implements only 6 (`getLocalNode`, `listPeers`, `membershipSnapshot`, `streamTopology`, `lookupResource`, `issueJoinToken`). Eight proxy routes 404 at the service. | **Marked** — `KNOWN_GAPS` in `svc-fleet/src/contract-surface.spec.ts`; mesh area → `roadmap/networking.md` (no dedicated item yet). |
| 4 | **contract-only** | `eventSyncContract` (3 procedures: `listStreams`, `findStreamById`, `streamSync`) has no controller in `svc-fleet` and is mounted nowhere. | **Marked** — `KNOWN_GAPS` in the fleet spec. |
| 5 | **served, un-mountable** | `previewsContract` (3), `meshEnrollmentContract` (2), `databaseContract` (13) and `invitationContract` (4) are served by their services but absent from `serviceSurface()`, so no client can reach them through the BFF. `database` and `previews` also have no web caller. Enrollment is deliberate (node joins have no session); the other three are schedule gaps. | **Marked** — matrix §1; `roadmap/features.md` (databases/backups) and `roadmap/projects-services.md` (invitations). |
| 6 | **served ≠ contract** | `svc-project` serves `POST /config-repo/*` (7) and `* /projects/{id}/manifest/*` (5) with **no contract**: no router in `packages/contracts/project`, so the BFF cannot mount them. | **Marked** — `KNOWN_UNCONTRACTED` in `svc-project/src/contract-surface.spec.ts`, with the remove-on-contract instruction. |
| 7 | **SSOT** | `packages/contracts/runtime/modules/deployment/schemas.ts` re-declared `deploymentObservabilityContextSchema` and `deploymentExecutionProgressSchema` instead of importing the canonical entity schemas — a field added on one side would silently be missing from the other, and nothing compared them. | **Fixed**: both now come from `@deployer/contracts-entities` and are re-exported. |
| 8 | **dead contract fields** | In the deployment entity/contract, `progress.{overallPercent, phasePercent, completedNodes, activeNodeId, etaSeconds}` and `observability.parentSpanId` are declared but referenced by no code outside `packages/contracts` (every other entity field in the same trees is read or written somewhere). `deploymentCompileRollbackEdgesInputSchema.includePolicyTriggers` is accepted (default `true`) and ignored by `compileRollbackEdges`, which labels every rollback edge `trigger: 'policy'` unconditionally. | **Marked only** — populating progress/observability is `roadmap/observability.md` (`OBS-001`) work; `includePolicyTriggers` is the same class. |
| 9 | **error-code drift** | `packages/nest/effect/src/authz.ts` throws `SERVICE_UNAVAILABLE` (503) for an authz backend that cannot answer, and `svc-orchestrator`'s wizard throws it for an unreachable upstream, but neither `standardDomainErrorContracts` nor the orchestrator contract declares it. `setupAppContract` does. | **Marked** — decisions live in authz core + orchestrator (out of scope); it belongs with `SEC-072`/authz roadmap, not a one-line contract edit. |
| 10 | **stale docs** | `docs/feature-status/README.md` claimed "Fleet — no controller needed" and "GitHub — NO ORPC contract". Both are false in the v3 tree. AGENTS.md and two source comments cited `scripts/check-service-surface-parity.py`; the script is `.ts` (and `apps/api/AGENTS.md` invoked it with `python3`). | **Fixed** (claim + reference only). |
| 11 | **unwired guard** | `scripts/check-service-surface-parity.ts` exists and passes (the BFF↔web copies are identical, 53 significant lines), but it is not part of `bun check` and no hook runs it — the "fails the build if the two diverge" claim in AGENTS.md is still only true when someone runs `bun run check:service-surface-parity`. Same for `check:contract-errors`. | reported — wiring them into `check` is a CI decision (`roadmap/architecture.md`, `ARCH-091`). |
| 12 | **phantom dep** | `svc-project` imports `yaml` from `src/modules/config-repo/domain/config-repo-documents.ts` without declaring it; the workspace only resolved it by hoisting (and not at all on a clean install). | **Fixed** (`yaml: catalog:utils` added to the workspace, matching `shared`/`runtime`). |

**Authz audit (clean):** every `.effect()` handler in the BFF and the five services carries one of `requireAuth()`, `accessRequired/Deferred`, `requireSystemActor()`, or is deliberately anonymous with a comment stating why (setup wizard, health probes, mesh enrollment where the join token *is* the credential, console state page, orchestrator gate). No new procedure was found with a missing declaration.

**Error declarations (clean):** `scripts/check-contract-errors.ts` passes (462 procedures, all declare `.errors()`).

---

## 3. Findings that are *not* fixed, and why

1. **`template.*` (FEAT-001).** The fix is a generator target + delegation controller + surface entry — a feature decision, not a mechanical edit. `KNOWN_UNSERVED` pins it.
2. **8 mesh procedures.** Implementing them wires fleet → node-agent streams; schedule under `roadmap/networking.md` (add an item).
3. **`eventSyncContract`.** No owner in the roadmap; either contract it or delete the module. Recorded in the fleet spec.
4. **Un-mounted namespaces** (database, previews, invitations). Publishing them requires a surface decision + web consumer; each has a roadmap area.
5. **Dead deployment fields.** `progress`/`observability` are meant to be populated by the observability stream work (`OBS-001`); `includePolicyTriggers` needs the rollback compiler to honour it.
6. **`SERVICE_UNAVAILABLE` undeclared** on the orchestrator/standard error sets. Touches authz core; needs an owner decision on whether it is a *standard* error.
7. **Path hygiene (cosmetic, no mismatch):** `push.channels.*` resolves to `/push/push/channels` — the procedure `.path()` repeats the router prefix `/push`. Contract and server agree, so nothing is broken; the declared URL is just ugly. Changing it is a public-URL change, so it is left to whoever versions the API.
8. **`orpc.users.getProfile` / `orpc.storage.uploadImage`** appear only in comments and `lib/orpc/README.md`, not in code. Doc-level; no call site to fix.

---

## 4. What now enforces this

| Guard | Fails when |
|---|---|
| `svc-project/src/contract-surface.spec.ts` | a contracted procedure has no controller, a served route leaves the contract, or a listed gap is fixed without being removed from the list |
| `svc-fleet/src/contract-surface.spec.ts` | same, including the 11 mesh/event gaps |
| `svc-runtime/src/contract-surface.spec.ts` | same, including `database.*` |
| `bff/src/orpc/http-surface.spec.ts` | the BFF serves a contract procedure without `@Implement`, or serves a route the contract does not declare |
| `scripts/check-service-surface-parity.ts` | the BFF and web namespace lists diverge |
| `scripts/check-contract-errors.ts` | a procedure declares no typed errors |

The gap lists are comparison targets, not exclusions: fixing a gap without removing its entry fails the test in the other direction. That is the property that keeps a known hole known.
