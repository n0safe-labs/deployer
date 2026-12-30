# Deployment Architecture Series — Index & Executive Summary

> **Date:** 2026-08-06 (study) · corrected 2026-11-18
> **Status:** Historical study, kept for its rationale. Where it disagrees with the code, the code wins. In particular,
> `repo-config-system.md` is now the **implemented** reference: `deployer.yaml` is the source for the fields it declares
> (`DEC-FEAT-4`), not a proposal, and the DB is not the SSOT for them. The preview trace here and the "preview world is
> disconnected" finding predate the PROJ-164 resolution engine; see `repo-config-system.md` §3 for what actually runs.
> **Scope:** Deployment environment hierarchy, project service interdependencies, config-file-in-repo (K8s/GitOps-style) system, single recommendation
> **Branch:** n/a (docs only)

## Executive summary

This study evaluated five architectures for (1) environment hierarchy + inter-environment dependencies, (2) per-project service dependency modeling, and (3) a config-file-in-repo system. **The recommendation is System C — "RepoProposal" (HYBRID): a repo file is a *proposal*, a webhook parses and Zod-validates it (reusing `compose-parser`), and materialization makes the **DB the single source of truth (SSOT)**.** System A "EnvGraph" (DB-first promotion DAG lattice) is the runner-up and fully compatible with C; System E "MeshOverlay" is the north-star for A58 shared-dependency support but is greenfield and highest-complexity.

**Key finding:** v3 has rich, well-specified contracts — axioms A9–12, A46–52, A56–59, A61–86, A98–105, A178–185, ORPC contracts, Zod schemas — but most runtime machinery is **unwired**: fleet services (`service-dag`, `fleet-rollout-planner`, `fleet-readiness-gate`, `fleet-rollback`, `fleet-failure-containment`, `cross-project-gate`, `drift-reconciliation`) have zero consumers; `github_deployment_rules` and `github_repository_configs` have zero consumers; `environment_promotions` and `environment_templates` are dead tables. The **preview world is disconnected**: the webhook's `serviceId` resolution is broken (`github-webhook.controller.ts:163`), naming/TTL are hardcoded, routes are DB-only and never sync to Traefik's filesystem, build trigger and health-gated deployment are missing. Preview coverage today ≈ 35–40% of the target lifecycle.

**Decision context (as studied):** DB-first (T274, in progress: local SQLite + global Postgres, DB = SSOT) was the constraint at the time. It was later resolved the other way for declared config: a project described by `deployer.yaml` is file-managed and the UI is read-only for the fields the file owns (`docs/architecture-design/repo-config-system.md` §1). Do not read the "System C" recommendation below as current behaviour.

## How to read the series

Start with `candidate-systems.md` (the five options), then `decision-matrix.md` (the scored recommendation), then `repo-config-system.md` (the chosen config-file design). Use `deployment-axiom-mapping.md` to audit rulebook conformance, `preview-lifecycle.md` for the end-to-end trace, `deployment-architecture-features.md` for the build roadmap, and `gaps-and-open-questions.md` for what is unresolved.

| Doc | Contents | Covers | Priority |
|---|---|---|---|
| `RFD-TEMPLATE.md` | The design gate every RFD must follow: problem, flow, states, copy, a11y, DX, reorg, tickets, verification | any new feature or reorg | Read before writing an RFD |
| `RFD-agent-delivery.md` | How a conversation becomes a verified ticket: label state machine, pilot modes, per-PR watch, merge gate, verify-on-merged-commit | delivery loop | Read with `docs/delivery/WORKFLOW.md` |
| `RFD-ci-reliability.md` | CI reliability: a red check means a real regression — installer preflight test isolation, CI babysit procedure, flake-to-ticket handoff | CI reliability | Read with `docs/delivery/automations/ci-babysit.md` |
| `candidate-systems.md` | 5 systems A–E, each with env hierarchy, service deps, pinning, preview, drift, pros/cons, v3 fit, truth-direction + comparison table + service-dep DAG | SC1, SC4 | Read first |
| `decision-matrix.md` | Env-hierarchy patterns, 12-criterion decision matrix, HARD gate, sensitivity, recommendation | SC3, SC6 | Read after candidates |
| `repo-config-system.md` | Current reference: `deployer/v1` manifest, repo layout, inheritance, plan/apply/drift/rollback, revisions, UI lock; plus the original design's open items | SC2 | Read with the code |
| [`../model-defined-api/deployment-axiom-mapping.md`](../model-defined-api/deployment-axiom-mapping.md) | 36-row concept→axiom map, 15 axiom-change proposals, contradiction report | SC5 | Reference |
| [`../mesh/preview-lifecycle.md`](../mesh/preview-lifecycle.md) | 16-step current trace, 12-step target, sequence + state diagrams, edge cases | SC8 | Trace |
| [`../feature-status/deployment-architecture-features.md`](../feature-status/deployment-architecture-features.md) | Feature index + roadmap (W1/W2/W3) + 6 full feature specs | SC7 | Build order |
| `gaps-and-open-questions.md` | Truth-direction, UI mutation channel, digest write-back, next step | SC9 | Before deciding |

## Delivery

The agent delivery loop lives in [`../delivery/WORKFLOW.md`](../delivery/WORKFLOW.md) (state machine), [`../delivery/BOT.md`](../delivery/BOT.md)
(what the owner says to the bot), [`../delivery/KNOWLEDGE.md`](../delivery/KNOWLEDGE.md) (who writes which fact here), and
[`../delivery/automations/`](../delivery/automations/) (the six Orca automations, wired from the repo).
