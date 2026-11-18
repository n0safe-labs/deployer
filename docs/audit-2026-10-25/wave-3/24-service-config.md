# 24 — Service configuration rework

Baseline: wave-2 shipped most of proposal 41 (one `FormSaveBar`, baseline diff,
`FormField`, `service:update` gate, preview route deleted). This audits the remainder.

`CFG/` = `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/configuration`;
`SVC/` = its parent; `FORMS/` = `apps/web/src/components/forms`.

## 1. Modern direction

**The idea: a sealed draft against a baseline.** A configuration page is not a form; it
is the difference between what is stored and what a deploy consumes. Today it reads as a
form — 4–6 `Card`s, each with icon, title, description, every value the same weight, one
Save at the bottom unrelated to the fields it commits. The rework makes the **draft**
visible: each row carries its state, and the footer commits the draft.

```
Runtime                                 stored · 2 changed
───────────────────────────────────────────────────────
 Limits   Memory [1g   ]  CPU [1     ]  ○ inert
 Process  Command[node ]  Ports [3000]  ◐ next deploy
 2 unsaved · next deploy  Discard  [Save runtime →]
```

- **Kill the card chrome.** Sections become `<section>` blocks on a hairline
  (`border-border/60`) with an 11px uppercase tracked label in a 180px left rail; label /
  control / state gutter are three columns above `md`, stacked below. Same data, ~40%
  less height, no `backdrop-blur-xl` per box. Machine values (keys, hostnames, ports,
  timings, paths) are `font-mono tabular-nums`, right-aligned; prose labels stay sans.
- **A state gutter per row**, always text + shape, never colour alone: `● now`,
  `◐ next deploy`, `○ inert`, `≠ differs from live`, plus a left-edge bar when dirty.
  Wave-1's accessibility fix and the impact feature in one.
- **Motion is the draft only.** Footer slides in on first change (180ms ease-out), the
  dirty bar grows on the row, the diff drawer expands in place; reduced motion: appear
  and open, no slide.

**Sections decide by job, not by entity.**

| Section | Job | Why not merged |
|---|---|---|
| Overview (new landing) | stored vs live, and what is half-edited | the only place drafts from several sections meet |
| Runtime | the contract the process runs under: limits, health, lifecycle, process | one mutation (`service.update`), one prefetch |
| Build & run | how the artefact is produced and started | only page needing provider/builder schemas |
| Variables | what the process reads + environment membership | own write shape, own failure mode (two writes) |
| Network | how the service is reached | own endpoint (`serviceNetwork`), own prefetch (DNS, domains) |

**Save model.** One draft per section; commit sends **only dirty keys**
(`serviceUpdateInputSchema` is `.partial()`,
`packages/contracts/project/modules/service/crud/update.ts:8-14`). No autosave — a save
gates a deploy. Lifecycle: `idle → validating → saving → saved` with the effect named
(`Saved · applies on the next deploy` / `· applies now`), or `conflict`: add
`expectedUpdatedAt` to the update input and answer 409 with the current row, then offer
"review theirs / reapply mine". Drafts must survive a section switch: `useDirtyGuard` is
consulted only for `beforeunload` (`FORMS/use-dirty-guard.ts:67-78`) and no form reads
`confirmNavigation` (`general-view.tsx:222`, `network-view.tsx:188`,
`environment-view.tsx:251`, `provider-view.tsx:280`), so clicking the rail silently
discards edits. One session store keyed service+section fixes that.

**Diff vs running.** Compare against the **last successful deployment's resolved
config**, not the stored row. `deploymentCompiledPlanSnapshotSchema`
(`packages/contracts/entities/src/entities/deployment/plan.schema.ts:31-46`) holds the
compiled plan, but `context`/`metadata` are untyped records — the resolved config must be
projected in first. Until then "differs from live" degrades to "differs from stored" and
must say so. No third state.

**Validation.** One zod module per section, derived from `packages/contracts/common` +
`contracts-entities`, not the hand-rolled `validate()` at `general-view.tsx:122-144`.
Client-owned: port 1–65535 and disjoint from runner `ports[]`; timeout < interval;
retention `null` vs `0`; absolute unique mounts; key grammar and duplicates. Server-only
rules become a preflight (`POST …/configuration/validate`) returning per-field
diagnostics for DNS/domain conflicts, zone mismatch and provider↔builder compatibility.
Validate on submit, then on blur after the first attempt; never per keystroke on numbers.

**Provider schema.** The catalogue is versioned (`config.version`,
`packages/utils/provider-schema/src/catalog/*`) and the page ignores the version: a
config written against `1.0.0` renders under `1.1.0` with no signal. Show the mismatch,
keep unknown stored keys under "stored, not in this schema" with keep/remove, never drop
them silently. `DynamicField` supports only text/url/boolean/select/json
(`_components/provider-config/DynamicField.tsx:32-129`), so `buildArgs` is raw JSON and
any `type: 'array'` renders "cannot be edited here" (`:120-129`). Typed controls are the
feature: chips for arrays, key/value for records, JSON behind "show raw". Read mode uses
the same schema, masks `authSecretRef` and tokens, hides raw JSON (S8-12).

**Network and ports.** One fact, one owner. `service.port` is the container port ingress
targets → Network → Reach. `ports[]`, `command`, `args`, `volumeMounts`, `networkMode`,
`gracefulShutdownSeconds` are the process contract → Runtime → Process. Neither has a
coherent home today: the port sits in General (`general-view.tsx:331-343`) and the runner
config has **no surface at all** — nothing under `apps/web` reads `runnerConfig`,
`ports[]`, `volumeMounts` or `secretRefs`, though the API defaults them
(`apps/api/tier/project/src/modules/service/services/service-config-defaults.ts:124-155`).
`startCommand` is worse: a builder-schema field and a runner-config field. Make the
runner config the owner; render the builder value as "inherit from builder".

**Variables and previews.** Variables keep one value per key until the API stores
per-environment values; render the truth, no fake override columns. The membership save
still loops `ENV_NAMES` (`environment-view.tsx:290-307`), so a project's `qa` environment
cannot be toggled at all — use the `useProjectEnvironments` ids the seed already reads
(`:150-190`). Previews: the route is gone and must not return; preview behaviour is
project-level, linked from the Overview, never a config tab again.

## 2. Page organisation

| Current | Target | Action |
|---|---|---|
| `CFG/page.tsx` redirect (`:11-28`) | Configuration Overview | **replace** with a real landing |
| `configuration/general` | `configuration/runtime` | **rename**; identity → Overview inline edit; port → Network; Process block added |
| `configuration/provider` | `configuration/build` | **rename**, label "Build & run"; add runner strategy + process |
| `configuration/environment` | `configuration/variables` | **rename**; drop `ENV_NAMES`; secret-ref values |
| `configuration/network` | `configuration/network` | keep; owns port, reach, domains, DNS |
| `ServiceConfigSubNav` strip (`SVC/_components/service-config-subnav.tsx:53-81`) | section rail with change counts + `aria-current="page"` | **rewrite** |

Mobile: rail scrolls horizontally, the save bar sits above the safe area, the diff
drawer is a full-height sheet; no row needs a wide table.

## 3. Destructive actions

| Delete | Evidence | Why | Risk |
|---|---|---|---|
| 4–6 `Card` wrappers per page (~1,100 lines) | `general-view.tsx:287-577`, `network-view.tsx:270-760`, `environment-view.tsx:363-790`, `provider-view.tsx:326-520` | repetition hides the section as a unit, doubles scroll | markup only; do after the shell lands |
| `configuration/page.tsx` redirect | `:11-28` | a landing that redirects cannot show drafts or live-vs-stored | route stays, content changes |
| `ENV_NAMES` membership loop | `environment-view.tsx:290-307` | cannot enable a project-defined environment | seed already uses project envs (`:150-190`) |
| Bottom effect paragraph | `general-view.tsx:580-582` | duplicates the footer's impact tag in weaker words | none |
| `ConfigurationReadOnlyNote` per page | `configuration/_components/configuration-read-only-note.tsx`, used by 4 views | one sentence, one permission, four copies | keep one in the shell |
| `DynamicField` "cannot be edited" fallback + JSON-only arrays | `_components/provider-config/DynamicField.tsx:93-129` | a disabled input is a dead end | needs typed controls first |
| Preview config remnants | none left in `CFG/**` | now a **do not reintroduce** rule | note it in the rail comment |

## 4. New features & actions

| Capability | User value | Surface | Data / API need | Effort | Dependency |
|---|---|---|---|---|---|
| Section impact tags | ends "did this need a redeploy?" — every row is `now` / `next deploy` / `inert` | row gutter + footer | generalise `general/_utils/runtime-enforcement.ts` into a field→effect registry read by UI and tests | S | effect table verified against `apps/api` readers |
| Diff vs live | shows what the next deploy actually changes, field by field | Overview + `≠ live` per row + drawer | resolved config projected into the deployment snapshot | M | slice 25 owns snapshot shape |
| Draft tray | section switch stops destroying edits; all pending work in one place | rail counts, Overview, footer | session draft store + wire `confirmNavigation` | S | none |
| Validate preflight | catches DNS/domain/port conflicts before the write, not as a 400 toast | inline fields + footer summary | `POST …/configuration/validate` with field diagnostics | M | shares schema module with client |
| History & rollback | restores a known-good config without redeploying blind | Overview → History drawer; Restore creates a draft | revision table (section, actor, diff, at) or deployment snapshots | L | audit store (slice 27) |
| Secret references | removes plaintext credentials; `secretRefs[]` becomes editable | Variables value picker + Runtime → Process refs | secret store + `${{secrets.NAME}}` resolution at deploy; today only a fleet inventory exists (`dashboard/settings/secrets`) | L | secret API — no picker over nothing |
| `.env` dry-run per key | no bulk overwrite of staging values | Variables toolbar dialog | existing `mergeEnvEntries` + added/changed/removed decisions | S | none |

## 5. Implementation plan

1. **Shell + Overview (S).** `CFG/_components/config-section.tsx` (rail label, section
   state, state gutter) + `config-row.tsx`; reuse `FORMS/FormSaveBar`/`useDirtyGuard`,
   wire `confirmNavigation`; replace the redirect with identity inline edit, per-section
   change count, draft list, History entry. Check: dirty leave asks once; `aria-current`
   on the rail; a `qa` environment edit takes two clicks from the Overview.
2. **Runtime (M).** Port → Network; Process block over `runnerConfig` (command, args,
   ports, mounts, network mode, shutdown grace, `secretRefs` read-only until the secret
   API); inherited `startCommand`. Check: fields round-trip; ports disjoint from `port`.
3. **Build & run (M).** Typed `DynamicField` controls, version-mismatch banner, unknown
   keys kept, masked read mode, dirty-key partial save. Check: a forced schema 500 keeps
   stored config and disables Save.
4. **Variables (M).** Project environments in membership, secret-ref token, `.env`
   dry-run, key validation. Check: `qa` toggle persists; duplicates block Save; a
   half-failed save stays dirty.
5. **Impact + preflight (M).** Effect registry, row tags, `POST …/validate`, footer
   disabled reason. Check: every row carries one of three tags; a domain conflict blocks
   Save with a field-level message.

## 6. Acceptance criteria

1. Every section has exactly one commit control; it names the effect (`now` / `next
   deploy`) and Save sends only dirty keys.
2. No row is tagged by colour alone: text or shape plus assistive tech (`aria-live`
   footer, `aria-current` rail).
3. Switching sections with an unsaved draft preserves it; rail and Overview show the
   count; closing the tab prompts once.
4. A schema failure or version mismatch renders a blocking banner, keeps unknown stored
   keys, and never writes `null` over a stored config.
5. `service.port` edits only in Network; `runnerConfig` only in Runtime; the builder's
   `startCommand` displays as inherited, not owned.
6. Variables membership writes project-defined environments, not `ENV_NAMES`.

## Cross-slice notes

- **07 (forms).** The shell consumes `FORMS/`; a `FormSaveBar` contract change (effect
  slot, conflict state) must not be forked here.
- **22/25 (environments, deployments).** Per-environment values belong to the project
  editor; diff-vs-live needs the resolved config in the deployment snapshot, which 25
  owns.
- **27/29 (operations, permissions).** History & rollback reuse the audit store; a future
  `service:configure-sensitive` gate would guard Variables above `service:update`.
