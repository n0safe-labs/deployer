# Catalogue master summary
Rows: 11826 (aud 6733, arc 1540, fea 928, qad 824, cod 1699, git 102).
Clusters: 11647; absorbed by dedupe: 179; singleton clusters: 11514.
Kinds (rows): feature 5836, bug 1441, gap 868, debt 854, decision 823, subfeature 778, protocol 687, doc 165, test 161, schema 148, integration 65.
States (rows): planned 5549, claimed-shipped 2399, shipped 1435, partial 1152, unknown 1113, decided-not-work 126, abandoned 52.
Targets (rows): ticket:new 5815, verify 3783, nothing 1461, rfd:new 524, doc:fix 234, rfd:existing 9.
Priority (clusters): P0 56, P1 3246, P2 5775, P3 2570.
Epics: 21; ticket candidates listed: 370; deferred: 6377; P0 clusters: 56.

Epics (clusters/tickets/p0): E01 144/20/6; E02 151/20/5; E03 31/15/2; E04 503/20/5; E05 118/20/2; E06 1022/20/6; E07 876/20/7; E08 406/20/1; E09 625/20/2; E10 3055/20/1; E11 352/20/2; E12 115/20/1; E13 764/20/2; E14 501/20/5; E15 186/20/1; E16 341/20/4; E17 238/20/4; E18 39/15/0; E19 648/20/0; E20 32/0/0; E99 1500/0/0.

Ten biggest gaps: docs claim vs code/tests show
- Preview lifecycle: docs call it 35-40% unwired while code+tests ship teardown, branch, gateway, policy (w5-cod.md:1665,1761).
- `refreshEnvironmentStatus` has three states in three docs: no-op, NotImplementedException, fixed (FEA-305/629/806, w3-fea.md:1006).
- `.errors()` coverage: audit 3 sites vs plan 311 declarations vs gap catalogue 0 missing (FEA-905, w3-fea.md:1004).
- Traefik builder "write-once": premise falsified, Map.set is an upsert (FEA-309, w3-fea.md:1007).
- Static-file delete: "unimplemented" in overview, implemented in plan log (FEA-310/FEA-321).
- Seed B41 fleet zero-consumer list: 5 of 7 unwired, drift-reconciliation and reachability ARE wired (w5-cod.md:1759).
- PreviewEnvOverlayService called at deployment.service.ts:2927, not zero-caller (w5-cod.md:1760).
- github_deployment_rules live via DeploymentRuleService, github_repository_configs unconsumed, webhook serviceId resolved (w5-cod.md:1761).
- Preview DB teardown: teardownRun never calls previewDatabases.release, only the failure catch drops DBs (w5-cod.md:1762).
- needs-review label means opposite things in WORKFLOW.md and live GitHub; 15 labels promised vs 25 live (GIT-005/006, w6-git.md:164).
