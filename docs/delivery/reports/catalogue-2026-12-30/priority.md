# Priority rules

Applied once per cluster, on the representative row (highest-confidence state: shipped > claimed-shipped > partial > planned > abandoned > decided-not-work > unknown; ties prefer w5-cod then w6-git evidence).

- **P0** — listed in a source Top-10 (explicit id match) or blocks the delivery loop, merge gate, CI signal or a shipped surface outright.
- **P1** — a shipped or partial surface has a concrete defect (kind bug/gap, unproven or missing artefact), or a planned bug/gap with concrete `missing` and target ticket:new/doc:fix/verify.
- **P2** — planned feature, subfeature, protocol, schema, decision or debt with a clear home (target ticket:new/verify/rfd).
- **P3** — speculative or unknown state, abandoned, decided-not-work, or target `nothing`.

Cluster counts: P0 **56**, P1 **3246**, P2 **5775**, P3 **2570**.

## Every P0 cluster

| cluster | epic | rep title | area | state | why |
|---|---|---|---|---|---|
| CL-10557 | E12 | Drop or wire the 14 schema tables with no consumer | schema/global | partial | listed in source Top-10: COD-709 |
| CL-11213 | E14 | Redis store wired into a production limiter | rate-limit/redis-store | planned | listed in source Top-10: COD-1365 |
| CL-11270 | E15 | Setup wizard components inside @deployer/ui with injected SetupWizardApi seam | ui/setup | partial | listed in source Top-10: COD-1422 |
| CL-11497 | E16 | Wire the five fleet planning/rollback services (service-dag, fleet-rollback, fleet-rollout-planner, fleet-failure-containment, cross-project-gate) | fleet | partial | listed in source Top-10: COD-1649 |
| CL-11498 | E16 | Wire FleetReadinessGateService (fleet-readiness-gate) | fleet | partial | listed in source Top-10: COD-1650 |
| CL-11499 | E05 | Release owned preview databases on run teardown (not only on failure) | runtime/deployment | partial | listed in source Top-10: COD-1651 |
| CL-11500 | E16 | Remove or wire GithubRepositoryConfigRepository (`github_repository_configs` table) | fleet/github | partial | listed in source Top-10: COD-1652 |
| CL-11505 | E04 | Fix installer preflight spec so it stops inheriting `process.env` | cli/local-install | partial | listed in source Top-10: COD-1657 |
| CL-11517 | E07 | packages/auth permission-engine cascade scope skips FK-chain subquery | authz | partial | listed in source Top-10: COD-1669 |
| CL-11531 | E06 | apps/api/ARCHITECTURE.md promises BFF is the only public HTTP surface; admin/health routes must not bypass | api | partial | listed in source Top-10: COD-1683 |
| CL-11546 | E02 | 26 runtime modules (database, builds, automation, cdn, edge, storage, metering, runners, secrets-providers, trace-store, dev-sessions, build-sandbox, engine-broker-client, replica-fanout) are implemented in one 9750-line deployment service plus module dirs | runtime | partial | listed in source Top-10: COD-1698 |
| CL-11547 | E02 | Runtime module tree: authz, automation, build-sandbox, build-servers, builds, cdn, database, deployment, dev-sessions, docker, edge, engine-broker-client, metering, observability, providers, registry, replica-fanout, requests, runners, runtime-app, schedule-executors, schedules, secrets-providers, storage, trace-store, webhooks | runtime | unknown | listed in source Top-10: COD-1699 |
| CL-11550 | E01 | Flip RFD-002 header from `In review` to `Accepted` | delivery | planned | listed in source Top-10: GIT-003 |
| CL-11569 | E01 | All 6 tickets carry no state label (none `spec-ready`) | delivery | planned | listed in source Top-10: GIT-022 |
| CL-11585 | E06 | Open PR #51 Nest Doctor + CI gate consolidation (45 commits) | api | partial | listed in source Top-10: GIT-039 |
| CL-11588 | E02 | Open PR #48 runner failover merged leaving 6 FAILURE checks | ci | shipped | listed in source Top-10: GIT-042 |
| CL-11589 | E01 | Create `jwave` → `rewrite-v3` gateway PR | delivery | planned | listed in source Top-10: GIT-043 |
| CL-11592 | E01 | Arm per-PR watch on each open PR | delivery | planned | listed in source Top-10: GIT-046 |
| CL-11593 | E03 | Merge gate cannot accept any open non-dependabot PR | delivery | planned | listed in source Top-10: GIT-047 |
| CL-11602 | E02 | Two workflow generations report on the same PR | ci | planned | listed in source Top-10: GIT-056 |
| CL-11603 | E02 | Retired legacy suites still gate 18 of 19 open PRs | ci | planned | listed in source Top-10: GIT-057 |
| CL-11604 | E03 | 14 open dependabot PRs against `main` (stale branch) | ci | planned | listed in source Top-10: GIT-058 |
| CL-1247 | E11 | Metrics time-series store with retention and downsampling | observability | planned | listed in source Top-10: QAD-554 |
| CL-6613 | E04 | Keep production fail-closed with no silent fallback to local builds | cli | claimed-shipped | listed in source Top-10: ARC-0050 |
| CL-6903 | E04 | Keep no phase machine and no gate; sequence is one command or one engine event | orchestrator | partial | listed in source Top-10: ARC-0340 |
| CL-6983 | E14 | Fix the service settings FK defect that makes service-node settings vanish | settings | partial | listed in source Top-10: ARC-0420 |
| CL-7286 | E14 | Ship packages/extensions manifest schema and resolver | plugin | planned | listed in source Top-10: ARC-0723 |
| CL-7320 | E14 | Ship S0 ground repairs 0.1-0.10 incl service_settings | db | partial | listed in source Top-10: ARC-0757 |
| CL-7420 | E04 | Ship scheduled workloads as schema 0069 with multi-step runs | orchestrator | claimed-shipped | listed in source Top-10: ARC-0857 |
| CL-7603 | E06 | Move 106 process.env reads in 56 files to runtime config | api | planned | listed in source Top-10: ARC-1040 |
| CL-7765 | E17 | Resolve T274 DB-first vs A67 webhook-sync contradiction and 15 A-new proposals | docs | planned | listed in source Top-10: ARC-1202 |
| CL-7953 | E04 | Close swarm remaining gaps: live e2e, mesh-RTT provider, shared-PG CAS, UI pages | orchestrator | planned | listed in source Top-10: ARC-1390 |
| CL-7973 | E09 | Gap: provisionTlsCertificate only inserts a row, no certificate is requested or renewed | ingress | partial | listed in source Top-10: ARC-1410 |
| CL-8093 | E09 | Make provisionTlsCertificate register an SSL certificate record via TraefikService | ingress | partial | listed in source Top-10: ARC-1530 |
| CL-8370 | E06 | Apply the four pending shared-file snippets for the builds bundle (snippets 1, 2, 3, 5) | runtime | partial | listed in source Top-10: FEA-269 |
| CL-8373 | E07 | Runtime deployer secret provider (BLOCKER, runtime-owned) | runtime | partial | listed in source Top-10: FEA-272 |
| CL-8377 | E06 | Apply the pending shared snippets for status page, ChatOps and OIDC (blockers B-1/B-2) | api | partial | listed in source Top-10: FEA-276 |
| CL-8390 | E10 | Fix dashboard models.spec signedDurationMs timeline wording (-0.4 s vs -400 ms) | dashboard | partial | listed in source Top-10: FEA-289 |
| CL-8391 | E06 | Runtime tier baseline of ~2,033 type errors (services-move breakage) | api | partial | listed in source Top-10: FEA-290 |
| CL-9001 | E17 | enhancement-overview-100 and enhancement-overview-platform-100 premise errors (9 of 12 sampled items wrong) | doc | unknown | listed in source Top-10: FEA-904 |
| CL-9003 | E17 | Contradiction: STATUS.md places D/E on branch dwave unmerged; feature-catalogue implies D/E merged (PR #34) | doc | unknown | listed in source Top-10: FEA-906 |
| CL-9006 | E17 | No statement in PLATFORM_SOURCE_OF_TRUTH_TODOS.md is marked complete (614 unchecked, 0 checked) | doc | partial | listed in source Top-10: FEA-909 |
| CL-9022 | E11 | B04 alerting v2 and B07 retention overlap G08/G09 observability and retention completion | api | unknown | listed in source Top-10: FEA-925 |
| CL-9023 | E16 | Duplicate migration slot 0179: 20261213140000_0179_health_drop_cross_service_fks and 20261215000000_0179_node_drain_states | schema | unknown | listed in source Top-10: FEA-926 |
| CL-9329 | E05 | Open question 1: truth-direction BLOCKING (repo-as-proposal vs repo-as-truth) | config | unknown | listed in source Top-10: QAD-304 |
| CL-9441 | E07 | SEC-01 P0: node_config DB with platform secret mounted into every tier app running as root | runtime-sdk | planned | listed in source Top-10: QAD-416 |
| CL-9442 | E08 | SEC-02 P0: manifestVolumeSchema.source unvalidated, allows docker.sock bind | runtime-sdk | planned | listed in source Top-10: QAD-417 |
| CL-9443 | E07 | SEC-03 P0: node.state on service-door allowlist returns full node config secrets | runtime-sdk | planned | listed in source Top-10: QAD-418 |
| CL-9444 | E13 | SEC-04 P0: relay.call on service door forwards arbitrary path with swarm credential | runtime-sdk | planned | listed in source Top-10: QAD-419 |
| CL-9445 | E07 | SEC-05 P0: accessRequired clamped to shadow in every shipped process | authz | planned | listed in source Top-10: QAD-420 |
| CL-9451 | E13 | Deploy-time workload token minting and socket/env injection into workloads | runtime-sdk | planned | listed in source Top-10: QAD-426 |
| CL-9465 | E01 | Per-PR watch procedure armed on every open PR | delivery | planned | listed in source Top-10: QAD-440 |
| CL-9468 | E01 | Verifier runs on merged commit, answers each acceptance line | delivery | shipped | listed in source Top-10: QAD-443 |
| CL-9602 | E14 | Defect: Serve the public lane fails with ClusterSettingsUnavailable | mesh | planned | listed in source Top-10: QAD-578 |
| CL-9824 | E07 | P13 cross-project log read via declaration-only accessDelegated (P0) | authz | claimed-shipped | listed in source Top-10: QAD-800 |
| CL-9825 | E07 | P13 no secret masking anywhere in the log path (P0) | secrets | planned | listed in source Top-10: QAD-801 |
