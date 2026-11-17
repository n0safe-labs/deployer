# 41 — Service configuration redesign

Slice: service `configuration/**`, the service shell and the shared DNS card.
Audit: S8-02/04/05/06/08/10/11/12/13/15/17/18, F-02/03/04/05/06/12.

`CFG/` = `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/configuration`;
`SVC/` = its parent.

## Verdict

Configuration answers one question: **what will the next deploy of this service
do differently?** Today it answers nothing: five routes each seed a `useState`
bundle, every card renders its own Save, and all Saves write every field. There
is no baseline, dirty state, validation or permission gate, and one schema
failure persists `null` over a working provider config.

The design problem is not the bug list. It is that the surface has no **unit of
change**. A section is the unit: one baseline, one dirty count, one validation
result, one Save, one statement of when the change takes effect. The operator
should never have to guess which Save is theirs (S8-04, S8-05, F-05, F-06).

Decisions:

1. **Stay on routes, not one mega-page.** Each section has a different prefetch
   (provider needs schemas, network needs DNS providers + domains, variables
   needs links + templates); one page would fetch all of it on every visit and
   create one dirty state across four mutations. Keep four routes, delete the
   fifth, share one form contract.
2. **Per-section explicit save.** Sticky bar, dirty counter, Discard, no
   autosave. Config gates a deploy; silent writes destroy the staged-vs-live
   distinction.
3. **Partial updates are the safety mechanism.** `serviceUpdateInputSchema` is
   `.partial()` (`packages/contracts/project/modules/service/crud/update.ts:8-14`).
   Send only touched keys; omit `providerConfig`/`builderConfig` entirely when
   their schema did not load.
4. **No fake environment overrides.** The API has one value per key
   (`CFG/environment/environment-view.tsx:509-525`); render that truth until an
   override contract exists.
5. **Delete the Preview config route.** It is a POC the pipeline does not
   consume (S8-15).

## Target design

Job: change this service's runtime contract with one visible diff and one Save
per section, then know whether a redeploy is required.

Desktop (same four-slot shell on each route):

```
┌ api-gateway · active · 2/2 replicas ──────────────────────────────┐
│ Configuration   General │ Source & build │ Variables │ Network    │  routes
├───────────────────────────────────────────────────────────────────┤
│ General                                                           │
│  Identity     name / description / type                           │
│  Resources    memory / cpu / storage          [Not enforced]      │
│  Health       path / interval / timeout / retries                 │
│  Retention    max successful / keep artifacts / auto cleanup      │
│                                                                   │
│ ┌ sticky ───────────────────────────────────────────────────────┐ │
│ │ 3 unsaved changes · next deploy · Discard    [Save general]   │ │
│ └───────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────┘
```

Mobile: section links scroll horizontally; the save bar is fixed above the safe
area; cards stack; no action depends on a wide table.

Page inventory:

| Current | Target | Action |
|---|---|---|
| `CFG/page.tsx` → `general` | General | keep redirect; remove 3 Saves; move port out |
| `provider` | Source & build | keep route, fix schema failure |
| `environment` | Variables | keep path for now; relabel; split membership/variables into one transactional save |
| `network` | Network | keep; own the port; resolve inherited DNS |
| `preview` | — | **delete route, view, subnav entry** |
| — | Previews section | read-only "Preview defaults" summary + "not used by the pipeline" note |

Component inventory:

- **Add** `ConfigurationSection` (baseline, keyed seed, dirty, zod validation,
  permission gate, sticky bar, route-leave guard).
- **Add** `ConfigSaveBar` (dirty count `role="status"`, impact badge, Discard,
  Save; first invalid field receives focus) and `ConfigField`
  (label/`htmlFor`, help, error, `aria-invalid`, `aria-describedby`, optional
  marker; F-03, F-04, F-12).
- **Add** `InheritanceField`: "Inherit (project default) · currently X" with an
  explicit Clear override, for network provider/zone and parent-service values.
- **Keep/refactor** `EnvEditorToolbar` (`CFG/environment/_components/env-editor-toolbar.tsx:37-51`) and `EnvVarTable` rows (`CFG/environment/environment-view.tsx:584-687`).
- **Delete** per-card Save buttons, `ENV_META` colour map
  (`CFG/environment/environment-view.tsx:70-75`), the raw JSON read view
  (`CFG/provider/provider-view.tsx:481-515`), the free-text linked-service input,
  and the five unsupported edge-toggle rows (`CFG/network/network-view.tsx:354-390`).

Save model:

- Dirty = deep-diff against the server baseline captured on load, not `useState`
  inequality. `Discard` restores the baseline; `beforeunload` and in-app
  navigation are blocked with one confirm (F-02).
- Save validates the section schema, then sends only dirty keys. Button disabled
  while pending; no optimistic write; response becomes the new baseline.
- Success toast names the effect: "Saved · applies on the next deploy" for
  env/provider/port/resources/health; "Saved · applies now" for DNS records and
  domain bindings.
- Conflicts: no version precondition exists; last write wins. A 409 or `updatedAt`
  mismatch refetches and offers "review and reapply".

Environment overrides and provider safety:

- Variables membership lists **project** environments from `useProjectEnvironments`,
  not legacy `ENV_NAMES` (`CFG/environment/environment-view.tsx:316`), so `qa` /
  `feature-x` appear. Paused envs keep the badge; the config page renders no
  Deploy action (deploy belongs to the header).
- Target API: `environmentVariablesByEnvironment: Record<environmentId, Record<key, value>>`,
  resolved override → service default. Expand a key into per-env inputs only when
  an override exists; otherwise one value + "All environments". Do not ship
  columns before the field exists.
- One procedure `PUT /services/:id/variables` writes membership + values in one
  transaction, replacing the link-upserts-then-service-update chain
  (`CFG/environment/environment-view.tsx:197-218`). Until it lands, sequence both,
  keep the form dirty on any failure, and never toast success for half a change.
- Provider/builder: on either schema error render the error with Retry, disable
  Save, and never build from `providerSchema?.fields ?? []`
  (`CFG/provider/provider-view.tsx:112-124`). Omit untouched config keys. A
  provider swap with stored settings confirms the discard; Cancel restores the
  previous provider. Read mode uses the same schema labels, masks secret fields,
  and hides raw JSON behind a reveal (S8-12).
- Network passes the **resolved** zone to `DnsRecordsCard`:
  `resolvedZoneId = view.zoneId`, `resolvedZoneName = view.zoneName`
  (`CFG/network/network-view.tsx:622-627`), so inheritance enables provisioning
  and the empty state stops telling the operator to do what is already done
  (S8-13).

Editor targets:

- **Variables**: table, monospace key/value, per-row validation
  (`^[A-Z_][A-Z0-9_]*$`), duplicate keys block Save, default-masked values,
  `.env` import/export with counts.
- **Network**: one "Reach" card (visibility, TLS, redirect, port moved from
  General), domains saved immediately and labelled, provider/zone showing the
  resolved value, DNS records with provision-now separated from Save.
- **Source & build**: schema-driven provider + builder fields, no JSON.
  **Previews**: no editor (see Deletion).

Guardrails: Save is disabled when `!useProjectCan(projectId, 'service:update')`
(pattern at `SVC/_components/service-detail-layout-inner.tsx:120`) with one
`ProjectViewerNote` and read-only inputs (S8-06), and on any schema failure. The
section is the route; only the edit buffer is component state. Each page passes a
`PageFrame` fallback and the `loading.tsx` header bones go (S8-10, S8-11).

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| `CFG/preview/**` (route, 616-line view, subnav entry, `FIXED_ENV_OPTIONS`) | `CFG/preview/preview-view.tsx:41-56`, `:453-470`, `:603-613`; S8-15 | Writes contract/backend-resolution/linked-service settings the deploy pipeline ignores; free-text service ids and no validation | Confirm no orchestrator reads `preview`; persisted values stay untouched. If the lifecycle lands, the editor returns inside the Previews section with a service picker |
| Five per-card Save buttons on kept pages (General 3, Variables 2; Preview's sixth goes with the route): General `:261-270`, `:413-422`, `:477-486`; Variables `:291-299`, `:702-712` | S8-04, S8-05, F-05, F-06 | Every Save persists all fields; two labels with identical effect; Cancel cancels half a form | Requires the shared section shell and baseline first |
| `providerSchema?.fields ?? []` fallback path | `CFG/provider/provider-view.tsx:112-141`; S8-02 | A transient schema failure persists `null` and wipes provider + builder config | Schema error state must render before removing the fallback |
| Raw `JSON.stringify` read mode | `CFG/provider/provider-view.tsx:481-515`; S8-12 | Prints registry/build secrets in clear with no labels | Schema field list must render in read mode |
| `ENV_META` colour map and colour-only environment identity | `CFG/environment/environment-view.tsx:70-75`; S8-18 | Colour is the only environment signal; raw palette steps | Use text labels + `StatusBadge` tone |
| Five "Not supported" edge-toggle rows | `CFG/network/network-view.tsx:354-396`; guardrail 2 | Five disabled rows say nothing actionable; one sentence carries the same fact | None; keep the contract gap note |
| `maxSuccessfulDeployments` forced `5` when the field is cleared | `CFG/general/general-view.tsx:153-155`, `:174-180`; S8-04 | Writes a value the operator never chose | Retention is nullable; send `null`/omit unless edited |
| Environment switcher on config routes | `SVC/_components/service-detail-layout-inner.tsx:426-432`; S8-08 | `?env=` has no effect on these pages | Remove only for `configuration/*` routes |

## New features & actions

| Capability | User value | Surface | Data / API need | Effort | Dependency |
|---|---|---|---|---|---|
| Diff vs running config | Shows which stored changes are not live and what the next deploy will alter | Save bar expands to a diff drawer | Read the last successful deployment's compiled snapshot (`packages/contracts/entities/src/entities/deployment/plan.schema.ts:60`) against stored config | M | Snapshot must include service config |
| Validate before save | Catches invalid ports, health timings, duplicate keys, missing record content before a write | Inline + save-bar summary | Client zod per section; server diagnostics for domain/DNS conflicts | S | Section schemas mirror the contract |
| Secret references | Stops storing credentials in `environmentVariables` in clear | Variables value field + project secret picker | Secret store + `${{secrets.NAME}}` resolution at deploy (PROJ-023) | L | Secret API |
| Configuration history & rollback | Restores a known-good provider/env/network set after a bad change | Section header "History" drawer | Config revision table + restore procedure | L | API revisions |
| Environment override matrix | Per-env values with a default fallback, without duplicating keys | Variables key expansion | `environmentVariablesByEnvironment` + transactional `PUT /variables` | L | API |
| Impact tagging | Each saved field says "next deploy" vs "now", ending the silent-save ambiguity | Save bar badge per section | Field → effect map; network/ingress sync timing | S | Documented effect table |
| `.env` import hardening | Dry-run per-key decisions, not a bulk overwrite | Variables toolbar dialog | Existing `mergeEnvEntries`; add removed/kept counts | S | None |

## Implementation plan

1. **Shared shell (S).** Add `configuration-section.tsx`, `config-save-bar.tsx`,
   `config-field.tsx`, `use-unsaved-changes.ts` under `CFG/_components/`; wire
   General. Check: one Save, dirty counter, Discard, leave-guard, viewer read-only.
2. **General (S).** Drop three Saves, seed a baseline, stop defaulting retention,
   validate inline, move the port (`CFG/general/general-view.tsx:249-259`). Check:
   cleared retention persists `null`; a bad interval blocks Save.
3. **Variables (M).** Project environments, one bar over membership + values, key
   validation, duplicate block, `.env` import. Add `PUT /services/:id/variables`;
   sequence until then. Check: `qa` listed; duplicates cannot save; Cancel restores
   both.
4. **Network (M).** Resolved DNS props (`:622-627`), port in, `InheritanceField`,
   collapse unsupported toggles, separate immediate actions. Check: inherit can
   provision; port saves.
5. **Provider (M).** Schema-error block, omit untouched, confirm swap, masked read
   mode. Check: a forced 500 preserves stored config and disables Save.
6. **Delete preview + PPR (S).** Remove route/view/subnav and `FIXED_ENV_OPTIONS`;
   read-only summary in `/previews`; relabel Variables; add `PageFrame` fallbacks;
   drop `loading.tsx` bones. Check: preview route gone; no second header.

## Acceptance criteria

1. Each configuration page has exactly one Save control; it is disabled until
   the section is dirty, and disabled for a caller without `service:update`.
2. A provider/builder schema failure renders an error with Retry, disables Save,
   and a subsequent successful save preserves the previously stored config.
3. `Discard` restores every field in the section to the server baseline; a
   route change while dirty prompts once.
4. Variables lists project-defined environments, rejects duplicate/invalid keys
   before writing, and a failure in either membership or values leaves the form
   dirty with no success toast.
5. Default "Inherit (project default)" DNS shows the resolved provider/zone,
   lists records, and exposes Provision.
6. Clearing retention persists `null`, not `5`; the port edits only in Network.

## Open questions

- Should `environment` be renamed to `variables` in the route tree, or is the
  label change enough until slice 25 owns the full route diff?
- Does any orchestrator read `service.preview.*`? The deletion assumes no.
- Which fields apply without a redeploy — visibility/TLS only, or DNS defaults too?
- Is a config revision store acceptable, or should rollback reuse deployment
  snapshots (cheaper, but loses edits that never deployed)?
