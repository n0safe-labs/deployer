# 07 — Forms & configuration

Wave 2 shipped the primitives: `components/forms/{form-field,form-save-bar,use-dirty-guard,confirm-destructive}`
exist, every service config page has one `FormSaveBar`, per-card Saves are gone. Two
problems remain. The **unit of change** is wrong: four service routes are still named
after entities (`general`, `provider`, `environment`, `network`), so nothing says
which job the page serves. And the **guard is display-only** — `useDirtyGuard` returns
`confirmNavigation`, but no call site exists, so in-app navigation still discards
silently. The project side is five cards, each owning a fragment of one decision.

## 1. Modern direction

**The idea:** configuration is a **staged change set against a running deployment**,
not a settings form. Every surface answers, in order: *what is running, what am I
proposing, what happens when I commit*. The commit is one bar.

**Instrument, not admin panel.** Machine facts (ports, paths, keys, image tags) in
mono at `text-[13px]`, prose in sans; 200px label column, 480px control cap, help
under the control. Hairlines between sections, not nested cards: configuration stops
being a stack of `bg-card/40 backdrop-blur-xl` boxes, the strongest "component
sampler" signal left. Target 8–10 value rows at 1280×800.

**Colour and motion carry semantics only.** Amber = applies on next deploy, green =
now, `destructive` = removes something. A changed row gets a 2px left rule plus the
word "changed" in its SR text — never colour alone. Motion: bar 120ms, drawer 160ms;
`prefers-reduced-motion` makes both instant.

**Progressive disclosure is a state model, not a fold.** Each section renders one of
three states, and the summary is a real answer:

| State | Renders |
|---|---|
| Untouched | `value · source` (`512 MB · project default`, `postgres:16 · set here`) |
| Changed | old struck in muted → new in foreground, plus "changed" |
| Advanced (retention, health tuning, rollout) | closed row stating `2 non-default` |

`Edit` expands the control in place and nothing else moves. An untouched field never
paints an empty input.

**Inline vs dedicated form — the rule, not a taste:**

| Inline row edit | Form + `FormSaveBar` |
|---|---|
| one scalar, no cross-field invariant | two or more fields with an invariant |
| immediate, reversible effect (domain, DNS record, variable) | staged effect (build, provider, health gate) |
| no destructive consequence | destructive consequence (provider swap, port, TLS) |
| Esc reverts, Enter commits, blur commits only if valid | explicit commit, dirty count, Discard |

Never inline: credentials, provider selection, anything that changes the image. Esc
always means "revert this row", so inline rows are one-row form instances.

**Mobile and access.** Rows become label-over-value cards, the bar fixes above the
safe-area inset, inline edit opens a full-width sheet, the diff stacks. The bar is a
landmark (`aria-label="Change set"`), the dirty count is `aria-live="polite"`, and
masked secrets carry a textual "hidden" state.

### The behaviours, decided

- **One save contract.** `useConfigSection({ baseline, schema, mutation })`: baseline
  is the server snapshot from load; `dirty` is a deep diff of *touched* keys; Save
  validates, sends **only dirty keys**, and the response becomes the new baseline.
  Disabled when clean, pending, outside `service:update`, or when a dependency
  (provider schema) failed. `Discard` restores the baseline; one bar per section.
- **Diff vs running.** Bar reads `3 changes · 1 not live`; drawer columns are
  *running* (last successful deployment's compiled config), *stored*, *draft*. "Saved
  but not deployed" stops being invisible; the snapshot must include service config.
- **Validation.** One contract-derived Zod schema per section; validate on change,
  display after blur or first submit, inline with `role="alert"`. Cross-record checks
  (duplicate keys, DNS conflict, port range) stay server diagnostics; the error payload
  has no `fields` map, so a server failure shows one summary and focuses the first
  invalid field.
- **Destructive changes.** Never the Save button. Typed name to delete an object;
  consequence confirm when Discard cannot undo a config change; none for an inline row.
- **Environment overrides.** Explicit resolution: project default → environment →
  service → service×env override, each value labelled with its source. Only overridden
  keys expand into per-env inputs; the rest is one value plus "All environments".
  Until the contract exists the page says so: right honesty, wrong product.
- **Secrets.** Write-only: the API never returns a value; the UI shows `••••` and
  "last changed". Entry uses `SecretField` — masked, per-field reveal auto-hiding after
  30s, no reveal-all. Stored as `${{secrets.NAME}}`, never in `environmentVariables`;
  excluded from diff, draft, history and export.

## 2. Page organisation

The service has three configuration jobs; routes are named after the job. One owner
per fact: identity in the header, port in Network, resources/replicas in Runtime,
retention in Deploy.

| Current | Target | Job |
|---|---|---|
| `/configuration` → redirect `general` | `/configuration/deploy` | retarget redirect |
| `configuration/general` | **delete** | identity → header; resources/replicas → Runtime; health/retention → Deploy; port → Network |
| `configuration/provider` | `/configuration/deploy` | produce and accept a release: source, provider, builder, health gate, timeouts, retention |
| `configuration/environment` | `/configuration/runtime` | what each replica receives: variables, secrets, mounts, resources, replicas |
| `configuration/network` | `/configuration/network` | reach: port, visibility, TLS, domains, DNS; the immediate-save domain card splits out of the staged form |
| — | Deploy → History drawer | revisions and restore; a drawer, not a page |

Project side:

| Current | Target | Action |
|---|---|---|
| `/settings` (General, Deployment, Security, Resources, Contracts) | same route, anchored `Defaults · Security · Resources · Contracts` | keep; General's **form body deleted** — identity renames in the project header, base domain under Defaults |
| `/environments` (list + matrix) | keep | matrix stays; its `EnvironmentFormDialog` merges into the detail editor |
| `/environments/:envId` (312 lines, read-only, "Edit in Environments") | keep route, **become the editor** | delete the read-only shell and the dialog; one place edits an environment |
| `/environments/compare` | keep | the diff is the job; add Promote here |
| `VariableTemplatesCard` in service Runtime | Settings → Templates | delete from the service page: templates are global and the card says so |

**Merge or delete, one line each:** delete `general` (split to header/Deploy/Runtime/Network);
rename `provider` → `deploy`; rename `environment` → `runtime`, because "environment"
now means the project environment object and must stop also meaning variables; delete
the read-only environment shell, the dialog, and the project General form.

## 3. Destructive actions

| Remove | Evidence | Replacement |
|---|---|---|
| `configuration/general/` route + view (~560 lines) | one form holding identity, port, resources, health, retention — 14 fields on first paint | header, Deploy, Runtime, Network |
| `ENV_NAMES` gating in Variables | `environment/environment-view.tsx:175-187,290,381` filters membership by the fixed enum while the project page creates `qa` | project environment list; a real `qa` link cannot be shown or saved today |
| Network's second save semantic | page copy: "One Save applies visibility, TLS and DNS together; domain bindings are saved on their own" | *Exposure* (staged, one bar) and *Domains* (immediate inline rows) |
| Project `GeneralConfigCard` form | `projects/_components/configuration/GeneralConfigCard.tsx:145+` duplicates header rename and base domain | summary row linking to the header |
| Read-only environment shell + `EnvironmentFormDialog` | `environments/[environmentId]/environment-view.tsx`, `_components/environments/EnvironmentFormDialog.tsx` | the detail route is the editor |
| Silent route-leave, `revealAll` | `confirmNavigation` has no call site; `environment-view.tsx:247-248` | wire the guard into the section shell; per-field reveal only |

**Destructive-edit policy** (one `ConfirmDestructive`): typed name only for deleting
project/service/environment; consequence sentence for provider swap ("stored build
settings are discarded"), port change ("routing rule is rewritten"), public visibility
("reachable from the internet"), TLS off, last-domain removal; none for an inline row.
Secret rotation is a consequence confirm plus an audit entry, never a typed name.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | `useConfigSection` + one save contract | ends "which Save is mine"; partial writes stop clobbering | four config pages | — | S | shipped primitives |
| 2 | Diff vs running | separates saved from deployed; shows the next deploy's effect | bar + drawer | deployment snapshot with service config | M | #1 |
| 3 | Inline rows with source badges | domain/variable edits stop opening a form; inheritance visible | Runtime, Network, Defaults | resolution ladder | M | #1 |
| 4 | Environment override matrix | per-env values without duplicating keys or losing the default | Runtime → Variables | `environmentVariablesByEnvironment`; transactional `PUT /services/:id/variables` | L | API |
| 5 | Secret references | credentials leave `environmentVariables` | value field + picker | secret store, deploy-time resolution, audit | L | secret API |
| 6 | Section history & restore | recovers a known-good build/network config | Deploy → History | revision table, or deploy snapshots | L | revisions |
| 7 | Impact badge + pre-save summary | every field says next-deploy or now; the confirm lists the effect | field row + confirm | field → effect map | S | #1 |
| 8 | Draft recovery | crash or back no longer wipes a half-edited section | config shell + wizard | `sessionStorage`, secrets omitted | S | #1 |

## 5. Implementation plan

1. **Delete and rename (S).** Drop `general`; identity to header, port to Network,
   resources/replicas to Runtime, health/retention to Deploy; rename routes and nav;
   retarget the redirect. Check: only Network renders a port field; old URLs resolve.
2. **One contract (M).** Extract `useConfigSection` from the three inline copies
   (`general-view.tsx:219-227`, `environment-view.tsx:251`, `network-view.tsx:188`),
   send touched keys only, add the 409/`updatedAt` refetch, wire `confirmNavigation`.
   Check: leaving dirty prompts once; untouched keys absent from the body.
3. **Progressive disclosure (M).** Summary/value rows, advanced groups closed, source
   badges; delete nested card chrome. Check: first paint shows 8+ rows, no empty input.
4. **Diff (M).** Snapshot read, drawer with running/stored/draft, bar count. Check:
   saved-but-not-deployed shows "not live"; a deploy returns it to zero.
5. **Overrides and secrets (L).** API first; until then keep the honest note and `•`
   masking. Check: one `qa` override leaves production on the default, both labelled.
6. **Project side (M).** Detail becomes the editor; delete the dialog and read-only
   shell; delete the General form body; move templates. Check: one route edits an
   environment; `qa` created there appears on Runtime.

## 6. Acceptance criteria

1. Exactly three service configuration routes — Deploy, Runtime, Network — and
   `/configuration` redirects to Deploy.
2. Each section has one save control, disabled when clean, pending, or outside
   `service:update`; the request contains only touched keys.
3. Leaving a dirty section by link, back or reload prompts once; Discard restores
   every field, including membership and variable rows.
4. The bar distinguishes stored from running changes; after a deploy the "not live"
   count is zero.
5. A secret is never rendered, exported, diffed or drafted; reveal is per field.
6. Creating `qa` in the project editor makes it appear and save on Runtime, and no
   surface prints an `ENV_NAMES` value as a label.

## Cross-slice notes

Slice 05 owns the three-tab labels (Deploy / Runtime / Network), slice 06 the diff
table, slice 08 the schema-error and offline states, slice 22 the environment matrix.
This slice only moves the editor so one route owns it.
