# 09 — Configuration ×4 sections, every field

Settled upstream: `wave-3/REWORK.md` §4.6 (24 wins on section names, 07 keeps the three
jobs), `07-forms-config.md` (one save contract), `24-service-config.md` (sealed draft,
impact tags, runner-config ownership). This slice does not re-decide the shape; it
enumerates the fields that shape has to hold.

## 1. Scope & method

`CFG/` = `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/configuration`.

| | Count |
|---|---|
| Files under `CFG/` | 17 (3,479 lines) |
| Section views | 4 — `general` 613, `provider` 540, `environment` 815, `network` 780 (2,748 lines) |
| `<Card>` elements wrapping a section | 16 (`general` 4, `provider` 3, `environment` 3, `network` 6) + 1 inside `DnsRecordsCard` |
| Lines of JSX enclosed by those cards | 1,382 (`general:287-577`, `provider:327-516`, `environment:369-781`, `network:268-755`) |
| `FormSaveBar` instances | 4 (`general:592`, `provider:527`, `environment:792`, `network:765`) |
| `ConfigurationReadOnlyNote` instances | 4 (`general:282`, `provider:323`, `environment:364`, `network:251`) |
| Fields enumerated below | 57 (14 general, 8 provider slots, 11 variables, 24 network) |
| Fields whose save reaches a reader without a deploy | 6 of 57 |
| Fields with no reader at all | 12 of 57 |
| `confirmNavigation` call sites | 0 (`grep -rn` → only `use-dirty-guard.ts:80-92` and its test) |
| `aria-current` in the section rail | 0 (`service-config-subnav.tsx:53-81`) |

Effect vocabulary, used as the fourth column everywhere: **now** = an `apps/api` reader
consumes the stored value without a deploy; **next deploy** = only the deployment →
container path reads it; **inert** = stored, no reader.

## 2. Current state, field by field

### 2.1 `configuration/general` — 14 fields, 4 cards

| Field | Control | Validation | Effect (read by) | Verdict |
|---|---|---|---|---|
| name | text | required, trimmed (`:124`) | now — route label `dnsLabel(service.name…)` `platform-routes-source:281` | move → Overview inline edit |
| description | textarea | none | inert (display only) | move → Overview |
| type | text + `<datalist>` (`SERVICE_TYPES`), free text | **none** (`validate()` skips it) | next deploy — `serviceType` in the run payload `service.service.ts:390` | move → Overview, become a `Select` |
| port | `number` | int 1–65535 (`:125-129`) | now — ingress target port `platform-routes-source:272-289` | **move → Network**, own defect below |
| memory | text + datalist, 7 presets | none | inert (`runtime-enforcement.ts:65`) | move → Runtime |
| cpu | text + datalist, 6 presets | none | inert (`:66`) | move → Runtime |
| storage | text + datalist, 5 presets | none | inert (`:67`) | move → Runtime |
| healthCheckPath | text | must start `/` (`:130-134`) | inert (`:68-69`) | move → Runtime |
| healthCheckInterval | `number` | int ≥ 1 | inert | move → Runtime |
| healthCheckTimeout | `number` | int ≥ 1; **no `timeout < interval` rule** | inert | move → Runtime |
| healthCheckRetries | `number` | int ≥ 0 | inert | move → Runtime |
| maxSuccessfulDeployments | text + datalist, 6 presets | int ≥ 1 | now — sweep limit `deployment-retention.policy.ts:24-33` | move → Deploy… no such section; see §4.11 |
| keepArtifacts | Switch | none | now — `=== false` deletes images `deployment-retention.service.ts:94` | move with retention |
| autoCleanup | Switch | none | now — `=== false` disables the sweep entirely (`policy.ts:30`) | move with retention |

Every runtime row carries a `Not enforced yet` badge (`general-view.tsx:378-514`), seven
of them, each with a `title` naming the reason. The card description repeats it in
prose (`:359-363`, `:429-433`) — three statements of one fact per field group.

### 2.2 `configuration/provider` — 2 fixed slots + 18 schema fields

| Field | Control | Validation | Effect | Verdict |
|---|---|---|---|---|
| providerId | `Select`, 2 providers (`github`, `static`) | none; changing it resets the builder (`:293-298`) | next deploy `deployment-request-resolution:157-203` | keep → Build & run |
| builderId | `Select`, filtered to compatible (6 builders) | disabled until a provider is chosen (`:373`) | next deploy | keep → Build & run |
| providerConfig.* | per-schema: `repositoryUrl`→`GitHubRepoPicker`, `branch`, `buildContext` / `artifactPath`, `cleanUrls` | none client-side; `required` renders `*` only (`DynamicField:30`) | next deploy | keep, typed |
| builderConfig.* | per-schema: `dockerfilePath`, `buildArgs` / `installCommand`, `buildCommand` / `composeFile`, `serviceName` / `buildpackBuilder`, `buildCommand`, `startCommand` / `buildCommand`, `startCommand` / `image` | none | next deploy | keep, but see §4.4 |

18 catalog fields in total: 14 `text`, 1 `url`, 2 `boolean`, 1 `json`, **0 `select`**,
**0 `array`** (`catalog/*.ts`). `DynamicField` handles 5 of the 9 declared types
(`config-schema.ts:7-48` declares 9; `DynamicField.tsx:32-129` implements `text`, `url`,
`boolean`, `select`, `json`).

### 2.3 `configuration/environment` — 11 field kinds

| Field | Control | Validation | Effect | Verdict |
|---|---|---|---|---|
| Environment membership ×4 | On/Off button, `aria-pressed` (`:410-435`), fixed `ENV_NAMES` | none | now — `service_environments` links drive deploy targets | **broken: only 4 names, see §4.7** |
| Config link | route link per env, disabled when no link row (`:439-467`) | — | — | keep |
| Deploy link | route link, disabled when env paused (`:468-497`) | — | — | keep |
| Template apply | one button per project template (`:507-539`) | none; overwrites keys silently (`:324-339`) | draft only | move → Settings per 07 |
| Variable key | mono `Input`, 256 px (`:621-647`) | `KEY_RE` + duplicate count (`:253-277`), `aria-invalid` + `role="alert"` | next deploy `deployment-request-resolution:508-512` | keep |
| Variable value | `password` input, per-row reveal, `revealAll` (`:660-683`, `:348-354`) | none | next deploy | keep; see §4.9 |
| secret? badge | `Badge` from `isLikelySecretKey` (`:648-656`) | heuristic only | none | keep, honest |
| Remove row / Add row | icon button / outline button (`:733-749`, `:763-779`) | — | draft only | keep |
| Search | `Input` filtering keys client-side (`env-editor-toolbar:78-89`) | — | — | keep |
| Import `.env` | dialog: textarea → parse → preview counts → Apply (`env-editor-toolbar:160-278`) | `parseEnvFile` errors block Apply (`:177`) | draft only | keep |
| Export / Copy `.env` | download / clipboard (`:55-74`) | none — **exports plaintext even while masked** | — | keep with a gate (§5.5) |

### 2.4 `configuration/network` — 24 fields

| Field | Control | Validation | Effect | Verdict |
|---|---|---|---|---|
| visibility | `Select` public/private (`:285-306`) | enum cast `as RouteVisibility` | now — `serviceVisibility()` `platform-routes-source:285` | keep → Network → Reach |
| tls.enabled | Switch, forces `visibility:'public'` when on (`:319-334`) | none | **inert** — no reader outside the update path | keep, tag inert |
| tls.httpRedirect | Switch, disabled unless public+TLS (`:340-353`) | none | **inert** | keep, tag inert |
| www/basic-auth/gzip/path-strip/IP allowlist | *no control* — paragraph (`:373-378`) | — | inert | delete the card, keep a note on Reach |
| project domain list | read-only rows + `primary` + subdomain badges + existing bindings (`:405-463`) | — | — | keep as context |
| domain binding ×N | `DomainEntryRow` + confirmed remove (`DomainEntryRow:60-88`) | — | next deploy (`domainUrl` from routeSync `deployment-execution-workflow:792`) | keep, immediate |
| new binding: projectDomainId | `Select` of unbound domains (`AddDomainEntryForm:150-179`) | none | next deploy | keep |
| new binding: subdomain | `Select` when the domain lists them, else free text + Root (`:186-236`) | `sanitizeSubdomain` + allowed-list check (`:100-116`) | next deploy | keep |
| new binding: basePath | text `"/v1"` (`:240-252`) | `sanitizeBasePath` | next deploy | keep |
| new binding: isPrimary / sslEnabled | two Switches (`:256-275`) | none | next deploy | keep |
| dnsProviderId | `Select` + `Inherit` sentinel `__inherit__` (`:515-555`) | `''` = inherit (`:89-97`) | now for the record read; next binding for provisioning | keep |
| zoneId / zoneName | `Select` fed by `useCloudflareZones(providerId)` (`:567-625`) | zone name copied from the chosen zone (`:580-587`) | same | keep |
| recordType | `Select` A/AAAA/CNAME/TXT (`:664-681`) | `isRecordType` guard | next binding `service-network.service:278-281` | keep |
| recordContent | text + datalist (`:684-696`) | none | next binding (`:282-285`) | keep |
| proxied | Switch (`:710-715`) | none; **seed defaults `false` while the contract default is `true`** (`:100-101` vs `network.schema:88`) | next binding (`:286-289`) | fix seed |
| autoProvision | Switch (`:717-726`) | none | now — creates records at bind time | keep |
| DNS records table | 5 columns Name/Type/Content/TTL/Proxy, **whole zone, unfiltered** (`DnsRecordsCard:100-148`) | — | read | scope to this service (§5.4) |
| Provision record | dialog: name, type, TTL, content, proxied → own mutation (`ProvisionRecordDialog`) | name+content required (`:67`) | now | keep |
| Ingress & edge / DNS links | 2 buttons in a dashed card (`:733-755`) | — | — | keep, move to Reach |

## 3. Target specification

Four sections, row order, one bar each. Rail labels stay as wave-3 §4.6 left them; the
`Save <x>` label must name the effect.

**Runtime** (`general` renamed) — rail label *Runtime*, save `Save runtime · next deploy`.
Rows: `Limits` (Memory, CPU, Storage) → `Process` (Command, Args, Ports, Volume mounts,
Network mode, Graceful shutdown, Secret refs) → `Health` (Path, Interval, Timeout,
Retries) → `Inherited` (Start command — read-only, "inherit from builder"). Inert rows
carry `○ inert` in the gutter, not a badge under the control.

**Build & run** (`provider` renamed) — save `Save build · next deploy`. Rows: `Source`
(Provider, then its schema fields) → `Builder` (Builder, then its schema fields) →
`Housekeeping` (Max successful deployments, Keep artifacts, Auto cleanup) → `History`
drawer entry. A schema version line above the groups: `schema 1.0.0 · stored 1.0.0`.

**Variables** (`environment` renamed) — save `Save variables · next deploy`. Rows:
`Membership` (one toggle row per project environment, `+ Add environment` link) →
`Variables` (key/value rows, per-row reveal) → `Secret references` (read-only list until
the API exists) → toolbar (search, import, export, copy) in the section header.

**Network** (kept) — save `Save network · applies now`. Rows: `Reach` (Port, Visibility)
→ `TLS` (Enabled, HTTP→HTTPS, both tagged `○ inert` while nothing reads them) →
`Domains` (bindings, immediate, own inline add) → `DNS provider & zone` (Provider,
Zone) → `Record defaults` (Type, Content, Proxied, Auto-provision) → `Records` (table,
filtered to this service's hostnames).

Save bar: one per section, `aria-label="Change set"`, `aria-live` count, effect tag in
the label, `Discard` restoring the draft baseline **and** stating what it cannot undo
(domain bindings, membership already written). Impact tags are per row, never colour-only.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| 4.1 | Cards are the section wrapper: 16 `<Card>`s enclose 1,382 lines; each repeats icon + title + description before one to three controls | `general:287-577`, `network:268-755` | 4–6 boxes per page, 14 rows of data on Runtime vs 8–10 target; the section stops reading as one unit |
| 4.2 | The read-only note is copied into four views; each page *also* disables a fieldset | `configuration-read-only-note.tsx:13-23` ×4 + `<fieldset disabled>` ×4 | a viewer sees the same sentence four times and still cannot tell which control is blocked by permission vs by a missing contract field |
| 4.3 | "cannot be edited here" dead end is latent, not live: the default branch (`DynamicField:120-129`) renders a disabled input for `number`/`textarea`/`password`/`array`, and no catalog schema uses any of them today | `config-schema.ts:7-18` (9 types) vs catalog (14 text, 1 url, 2 boolean, 1 json) | the first schema that adds an array ships a disabled field with no way forward; the fallback also silently drops the value from the save |
| 4.4 | Saving Build & run **rewrites `builderConfig` from builder-schema keys only**, so `strategy`, `networkMode`, `gracefulShutdownSeconds`, `ports`, `args`, `volumeMounts`, `secretRefs` are dropped; the row then fails the entity union and the API degrades it to `null` on read | `provider-view:205-241` + `config-fields:54-72` + `runner-config.schema:53-62` + `service.repository:57-59` | one save of "Dockerfile path" erases the runner contract; the next deploy starts with no command, no ports and no mounts, and the page shows schema defaults as if nothing happened |
| 4.5 | Same loss for unknown `providerConfig` keys — `buildConfigFromFields` iterates the schema, never the stored object | `config-fields:54-72` | `rootPath`, `autoSyncEnabled`, `webhookEnabled`, `authSecretRef` (all required by `provider-config.schema:3-15`) are never editable and vanish on save; 24 §1 asked to keep them |
| 4.6 | Schema version is fetched and discarded: `ConfigSchema.version` is in the wire type, `grep version` under `provider-config/` and `domains/provider-schema` returns 0 hits | `config-schema.ts:42-48`; catalogs pinned `1.0.0` ×8 | a config written against another version renders under this one with no banner, and 24's unknown-key/keep-or-remove flow has nothing to compare against |
| 4.7 | Membership is still the fixed enum: the page filters links through `ENV_NAMES` and saves by looping it | `environment-view:170-181`, `:290-305` | a project-defined `qa` environment can never be shown or toggled here; `ENV_NAMES` is 4 names, the project editor creates more |
| 4.8 | Membership and variables save in two writes, membership first | `environment-view:288-322` | when the variable write fails, memberships are already persisted; `Discard` then "restores" a state the server no longer has — half a change is applied and reported as not saved |
| 4.9 | Secrets are masked in the page but exported in clear by the same card, and `revealAll` exists | `env-editor-toolbar:55-74`, `:90-103`; the card itself says the API returns them in clear (`environment-view:548-554`) | `Export .env` hands the operator every credential with one click while the row still shows dots; the masking is theatre |
| 4.10 | No leave guard beyond `beforeunload`: `confirmNavigation` has no call site, and the section rail is plain `Route.Link`s | `use-dirty-guard.ts:67-90`; `service-config-subnav.tsx:60-78` | clicking Runtime → Network discards edits with no prompt; only a tab close or reload asks |
| 4.11 | The settled four sections have nowhere to put retention; 07 assigned it to "Deploy", which §4.6 deleted | `general-view:520-577`; REWORK §4.6 | retention stays wherever the shell lands by accident — and §4.12 makes that costly |
| 4.12 | Retention flags are seeded `?? false` and always written back | `general-view:99-105`, `:256-262`; `policy.ts:30` | a service with `deploymentRetention: null` (policy default: keep 5) silently becomes "keep 0, delete images" after **any** edit on the Runtime section, including a rename |
| 4.13 | `port` lives in Identity, and Network has no port at all | `general-view:331-343`; `network-view` (0 occurrences) | the page that owns domains and reach cannot show or edit the port its routes target; a port typo looks like a domain problem |
| 4.14 | `runnerConfig` has no UI anywhere: 0 references in `apps/web`, while the API defaults 8 execution fields + per-runner extras | `service-config-defaults.ts:116-160`; `runner-config.schema:53-62` | unreachable: `strategy`, `startCommand`, `args`, `ports[]`, `volumeMounts[]`, `secretRefs[]`, `networkMode`, `gracefulShutdownSeconds`, plus `replicas`/`namespace`/`deploymentName`/`serviceAccountName` (k8s), `queueName`/`concurrency`/`maxRetries` (worker), `jobName`/`datacenter`/`nomadNamespace`, `outputDir`/`indexFile`/`errorPage` (static), `profiles`/`environment`, and `environmentStrategies` on the entity |
| 4.15 | Two save semantics on one page, stated in prose | `network-view:257-262` | the footer says "changes apply on the next deploy"-class effect while domains and records already wrote; `Discard` cannot undo them |
| 4.16 | Dirty count is shallow: an array field counts as 1 | `use-dirty-guard.ts:38-51` | a 40-key `.env` import reads "1 unsaved change", and the provider page forces `config: boolean` for the same reason (`provider-view:276-291`) |
| 4.17 | Description cannot be cleared: empty → `undefined` → key omitted | `general-view:244`; `service.repository:731` (`...restInput`) | the user empties the field, saves, and the old text returns — with a success toast |
| 4.18 | The DNS records card lists the **whole zone**, unfiltered, and degrades a provider failure to `[]` on the server | `service-network.service:178-195`; `DnsRecordsCard:100-148` | a service page shows every record of the account's zone with no filter, no sort, no paging; a provider outage and an empty zone look identical |
| 4.19 | Required schema fields are enforced only server-side, and the error is a page-level `InlineError` | `DynamicField:30`; `provider-view:519-524` | a missing repository URL returns one sentence at the bottom of the page, not attached to the field that caused it |

Two fields are dead by construction and should be tagged, not deleted: per-service
`tls.enabled` and `tls.httpRedirect` (4 fields of state, 0 readers).

## 5. New features & actions

| Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|
| Key-loss preview | stops 4.4/4.5: before writing a schema-shaped config, list `stored keys this save will drop: 5` with a keep toggle | Build & run footer + confirm | compare stored object to built object; no API change | S |
| Retention simulation | "next sweep deletes 6 runs, 5 images" computed from `retentionLimit` | Runtime/Build housekeeping row | reuse `deployment-retention.policy.ts` in web, read run counts | S |
| Port ↔ run coherence | shows the last successful run's container port next to the field and says "needs a redeploy" when they differ | Network → Reach | last deployment's `containerImage`/port from the run record | S |
| Service-scoped record table | filter the zone table to hostnames this service owns, with "showing 4 of 812" | Network → Records | hostname match against bindings, client-side | S |
| Secret-aware export | export excludes `isLikelySecretKey` rows unless "include secret-looking keys" is ticked | Variables toolbar | none | S |
| Race guard on save | send `expectedUpdatedAt`, answer 409 with the current row | all four footers | `expectedUpdatedAt` in the update input (24 §1 already asks; this adds the row-level diff) | M |

## 6. Acceptance criteria + cross-slice notes

1. Every one of the 57 fields renders in exactly one of the four sections; `port` appears
   only under Network → Reach, and `grep` for a port input under Runtime returns 0.
2. Every row carries exactly one of `● now`, `◐ next deploy`, `○ inert`, plus text; the
   two TLS switches are tagged `inert` until a reader exists.
3. Saving Build & run with an unchanged builder keeps `strategy`, `networkMode`,
   `gracefulShutdownSeconds`, `ports`, `args`, `volumeMounts` and `secretRefs` byte-for-byte.
4. Saving Runtime with an unchanged retention block does not change
   `deploymentRetention` (no `null → {autoCleanup:false}` drift).
5. A stored config whose schema `version` differs shows a blocking banner and its unknown
   keys under "stored, not in this schema" with keep/remove.
6. Switching sections or clicking Back with a dirty draft asks once; the rail carries
   `aria-current="page"`; membership and variable rows are covered by `Discard`.
7. A project environment outside `ENV_NAMES` appears in Membership and toggles in one save.
8. Add an array field to any catalog schema and it renders chips, not a disabled input.

Cross-slice notes: slice 07 (environments) owns which environments exist — this slice only
consumes the list; slice 10 owns run records, so the port↔run check needs its last-run
read; slice 05 owns the DNS provider and zone pickers, which Network duplicates as an
override; slice 34/35 own secret reveal and export, so §4.9 and §5.5 are inputs to those,
not a second policy; slice 18 (forms) inherits `FormSaveBar`'s contract change (effect slot,
dirty-count semantics) rather than forking it here.
