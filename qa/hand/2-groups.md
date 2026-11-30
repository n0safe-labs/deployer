# Hand verification — Groups (GROUP-01…25)

Run: 2026-11-28, `http://web.deployer.localhost`, signed in as `admin@admin.com`.
All objects created for this run are prefixed `hv-grp-`. Existing groups were only read.

| id | verdict | evidence |
|---|---|---|
| GROUP-01 | WORKS | Groups → New project → `hv-grp-proj-a1`: toast "Project hv-grp-proj-a1 created"; reload → `/groups/company/hv-grp-proj-a1` exists. |
| GROUP-02 | WORKS | Tree row after reload: `hv-grp-proj-a1 / Live / 0 / 0 services / Open`; link `/groups/company/hv-grp-proj-a1`. |
| GROUP-03 | WORKS | New group → Plain, name `hv-grp-plain-a1` (later renamed), parent Company: `/groups/company/hv-grp-plain-a1`, badge "Group", 0 settings. |
| GROUP-04 | WORKS | New group → Product, `hv-grp-product-a1`: Settings Overview shows "Set here: Releases need approval (Production only) = Needed" and "Tier = Standard". Reload keeps both. |
| GROUP-05 | WORKS | New group → Team, `hv-grp-team-a1`: Overview shows exactly "Set here: Tier = Standard"; no approval preset. Reload keeps it. |
| GROUP-06 | WORKS | "New group here" on `hv-grp-plain-a1` created `hv-grp-child-a1`; address preview `company/hv-grp-plain-a1/name`; after reload the nested URL renders. |
| GROUP-07 | WORKS | Second root group named `hv-grp-plain-a1`: inline error "Something with this name already exists in this group."; Create group disabled. |
| GROUP-08 | WORKS | 70-char name → "Use lowercase letters, digits and dashes, up to 63 characters."; Create disabled. (UI slugifies names; `!!!` instead gives "Enter a name".) |
| GROUP-09 | WORKS | Manage → Name → Save details: toast "Renamed group to hv-grp-renamed-a2"; child path followed; new URL loads, old URL 404. Caveat: an immediate reload right after the toast can still show the old name (write races the toast). |
| GROUP-10 | WORKS | Move `hv-grp-child-a1` from renamed group to `hv-grp-product-a1`: preview warns "1 inherited setting changes (Tier not set → standard)"; after Move group the URL is `/groups/company/hv-grp-product-a1/hv-grp-child-a1` and it survives reload. |
| GROUP-11 | WORKS | Manage → Delete group on empty `hv-grp-team-a1` → alertdialog → Delete: toast "Deleted group …"; gone from tree after reload. |
| GROUP-12 | WORKS | `hv-grp-holder-a1` with one child: Delete group disabled, text "Move or delete what is inside first." Project groups with services instead say "This group is a real project. Delete it from the projects list." — still refused. |
| GROUP-13 | WORKS | `?tab=settings` → Overview: "Set here", "Locked…", "Not available yet" and Jump-to list; counts per category. |
| GROUP-14 | WORKS | Operations and ownership → Tier → Critical: toast "Set Tier to Critical"; after reload Overview shows "Set here: Tier = Critical". |
| GROUP-15 | WORKS | On parent `hv-grp-holder-a1`: Releases need approval → Needed, then "Lock for everything below" in the provenance panel. Persisted; child below sees the lock. |
| GROUP-16 | WORKS | Child `hv-grp-nested-a1`, Releases: "Locked by hv-grp-holder-a1. Only hv-grp-holder-a1 can change it.", value Needed, switch `aria-checked=true` and disabled — child cannot loosen it. |
| GROUP-17 | WORKS | Environments → Add environment `hv-grp-prod`, "Is this production?" on: row "hv-grp-prod / Production / Declared here"; survives reload. |
| GROUP-18 | WORKS | Added `hv-grp-staging` with production off: row "Other / Declared here" — lower than Production, promotion order staging → production; survives reload. |
| GROUP-19 | WORKS | Service ticked into a non-production env, then Remove: dialog "1 service loses its hv-grp-env-a1 instance… cannot be undone" → confirm removes env and the instance; reload shows only production. Note: deletion is allowed with warning (only the last production env is protected). |
| GROUP-20 | BLOCKED | Domain `hv-grp-proj-a1.sebille.dev` added with DNS account `main`; TXT `_deployer-verify.…` shown, status stays Failed, "Reading the chosen account's zone…" never finishes and no Verify action appears. Needs a reachable DNS provider / control of the zone. |
| GROUP-21 | WORKS | Before a domain the DNS provider row said "Set the domain first"; after setting Domain, the row is editable and offers account `main` (cloudflare); choosing it persists ("Set here: main"). |
| GROUP-22 | PARTIAL | Access → Give access (admin@admin.com / Viewer / group+below) lists the grant in the table and survives reload — but the page says "Preview: group access is saved in this browser until the platform stores it", and the grant is in `localStorage["deployer:group-access:v1"]`. Browser-local. |
| GROUP-23 | BLOCKED | Previews tab renders the running-preview table but "0 of 10 previews running… No preview is running here yet"; Company shows 0 too. A preview needs a repo-backed service plus a preview-triggering change; none exists in this environment. |
| GROUP-24 | WORKS | Network → Public routes on Company: 12 route cards (Domain, Certificate, Backend edge:8080 / phi-api:8443, Release rolling). My probe group shows 0 because it has no release/address. |
| GROUP-25 | WORKS | Groups search box, query `company/hv-grp-proj-a1/hv-grp-svc-a1`: result links to `/services/96ff42d3-cb5b-4439-9e29-0515a8a5ad76`. |

## What is actually good here

Group lifecycle is genuinely server-backed and coherent: create (plain/product/team), nest, rename (children move with the path), move (with an inheritance-diff preview), and delete all survive a `localStorage.clear()` + reload. Validation is real: duplicate siblings, empty names, slug length and non-empty groups all block with specific messages, and the create dialog previews the full address. Settings are the strongest part — presets land as explicit "Set here" values, tier edits persist, and the enforce/lock model is visible on both sides: the parent locks in a provenance ladder, the child shows "Locked by <parent>" with a disabled control, and moving a group previews the inherited change. The sensitive-change dialog is used for deploy-relevant settings (releases need approval). Environments work end to end, including a promotion order, an explicit impact dialog before deleting an env in use, and a guard that keeps the last production environment. Read-only Network/Previews overviews are honest about counts. Weak spots: access grants are still a localStorage "Preview", domain verification is unusable without a working DNS account, previews cannot exist without a deploy pipeline, and the add-service wizard tells you a server-backed group "exists only in your browser" (misleading copy). Two page reloads also hit the "Deployer could not start" error boundary right after env/lock writes, so async writes race the toast — reload once more and state is correct.
