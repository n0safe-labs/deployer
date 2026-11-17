# 29 — Content, terminology & i18n redesign

## Verdict

The console has a voice and no vocabulary. Its best sentences are specific and
honest, which is why Copy scores **2.80** — but every word is authored at the call
site, so one concept has four names (`Engine`/`Docker`, `Terminal`/`Shell`,
`Events`/`Activity`, `Dashboard`/`Command center`), one duration has four
formats, and one byte count has four implementations in two unit systems.

Worse, copy holds promises the product does not keep: "Invitation sent" with no
mail transport (`15 F-10`), "Not enforced yet" over two enforced rows (`10 F3`),
metadata advertising a password change that does not exist (`10 F2`).

This slice makes language a **system with one owner**: glossary with banned
synonyms, one format module, exhaustive enum maps, a 20-surface copy deck, and
copy honesty as a release gate. Translation is deferred.

## Target design

Job: every operator-facing string has a named owner, so a term, a format or a
promise changes in one place and every surface follows.

```
schema enum ──► lib/copy/enums.ts ────┐
product term ─► lib/copy/glossary.ts ├─► JSX (label / help / empty / error)
timestamp ────► lib/format/date.ts   │
bytes/dur/% ──► lib/format/quantity.ts ─┘
error code ───► lib/copy/errors.ts ──────┘
        test: banned terms · format bypass · enum coverage
```

Content has no breakpoints; the only responsive rule is that nothing may be
abbreviated into a different word (`Engine` is not a mobile alias for `Node engine`).

### Glossary (canonical → banned)

The `banned` column is machine-checked (C1). Two rules remove most drift: a term
is a noun **or** a verb, never both; the canonical label is this table, not the URL.

| Concept | Canonical | Banned / drift | Evidence |
|---|---|---|---|
| Root page | **Command center** | "Dashboard", "Overview" | `navigation.ts:146`, `page.tsx:79`, `breadcrumbs-model.ts:10` (`02 N6`) |
| Docker/shell/events names | **Node engine**, **Terminal**, **Activity** | "Engine", "Docker" as a nav noun, "Shell", "Console", "Events" | `navigation.ts:273,313,319` vs `breadcrumbs-model.ts:25,28,34-36` (`02 N5/N6/N13`) |
| Person with an account | **User** (platform) / **Member** (project) | "People", "Collaborator" | `users-view.tsx:297`, `MembersTable.tsx:167-176` (`15 F-18`) |
| Environment type field | **Kind** | "Type"; raw `stable`/`preview`/`ephemeral` | `EnvironmentFormDialog.tsx:148-158` (`15 F-14`) |
| A run of a service | **Deployment** (noun) / **Deploy** (verb) | "Build", "Run", "Release", "Trigger" | `deployments-view.tsx:470-476,725` |
| Unknown value | **—** | "N/A", "unknown", "null" | `services-view.tsx:328` |
| Edge entry point | **Ingress & edge** | "Public lane", "Tunnel", "Door" | `ingress-view.tsx:96` |

### Copy deck — the 20 surfaces that carry the product

Each row is a contract: the title is both document title and `PageHeader`, the
action is the one primary button, the empty state says what would be here and the
next step. Bold is new; the rest exists and is kept.

| # | Surface | Title | Primary action | Empty state | Failure line |
|---|---|---|---|---|---|
| 1 | `/dashboard` | Command center | **Deploy a service** | "Nothing deployed yet — connect a project" | **"Some sources could not be read"** + list (`03 CC-01`) |
| 2 | Nodes | Nodes | Add node | "No nodes yet — run the join command on a machine" | "Could not read the fleet" |
| 3 | Node detail | *node name* | Open terminal | — | "This node stopped reporting — last seen {ago}" |
| 4 | Cluster | Cluster | **Manage swarm** | "Single node — no swarm" | "Swarm state unread" |
| 5 | Network | Network | **Configure ingress** | — | — |
| 6 | Ingress & edge | Ingress & edge | **Add route** | "No route published yet — services stay private until you add one" | "Edge state unread" |
| 7 | Mesh | Mesh | **Show join command** | "Only this node is in the mesh" | "No peer reported in the last minute" |
| 8 | DNS | DNS | Connect provider | "No DNS account connected — records cannot be created" | "The provider rejected the request" + reason |
| 9 | Project domains | Domains | Add domain | "No domains yet — add one, then create its DNS record" | "The record was written but not verified yet" |
| 10 | Projects | Projects | New project | "No projects yet — create one to deploy" | "Deployment data unavailable" (`projects-view.tsx:266`) |
| 11 | Project overview | *project name* | Deploy | "No deployments yet" | **"N of M services could not be read"** |
| 12 | Services | Services | New service | "No services in this project yet" | "Service list could not be read" |
| 13 | Service workspace | *service name* | Deploy | "Never deployed — deploy to create the first deployment" | "The last deployment failed" + link |
| 14 | Service configuration | Configuration | Save changes | — | **"Not saved — {field}: {reason}"** (`15 F-03`) |
| 15 | Deployments | Deployments | Deploy | "No deployments yet" | "History could not be read" |
| 16 | Deployment detail | *short id* | Roll back | — | "The previous deployment stays live" |
| 17 | Analytics | Analytics | **Change range** | "No metrics for this range" | "This source reports nothing yet" |
| 18 | Containers | Containers | Create container | "No containers on this node" | "Docker engine unread" |
| 19 | Users & access | Users & access | Invite user | "No users yet — invite the first one" | "No users match your filters" + clear (`15 F-17`) |
| 20 | Settings hub | Settings | — | — | — |

Deck rules: **destructive** titles name object + consequence imperatively
("Delete project", "Retire secret") and confirm buttons repeat the verb, never
"Yes"/"Keep it" (`15 F-09`); **failure** uses one verb — "Could not …" for a
read, "Not saved" for a write, "Not deleted" for a delete.

## The format contract

One module per quantity; `lib/format/date.ts` documents why (`date.ts:1-35`).

| Quantity | Format | One implementation | Delete |
|---|---|---|---|
| Timestamp | `Sep 14, 2026, 14:30 UTC` — always UTC, always labelled | `formatDateTime` (`date.ts:65`) | 7 raw `toLocaleString()` calls, e.g. `audit-view.tsx:289` (`15 F-11`) |
| Age | `just now` · `45s ago` · `3 min ago` · `2 h ago` · `5 d ago`; absolute UTC in `title`; absolute on first paint | `formatRelative` (`workload.ts:56`) behind **one** `<RelativeTime>` | 3 duplicates: `_components/relative-time.tsx:45` (date-fns, "3 minutes ago"), `docker-relative-time.tsx:9`, `network-copy.tsx:130-141` |
| Duration | `45s` · `3m 05s` · `2h 10m` · `1d 4h` | `formatDuration` (`workload.ts:44`) | `docker/_utils/format.ts:75`, `service-health-card.tsx:23` |
| Bytes | `1.5 KiB` · `250 MiB` (IEC) | promote `formatBytes` from `docker/_utils/format.ts:9` | 3: `resource-snapshot-card.tsx:26`, `docker/images/models.ts:95`, `settings/_utils/maintenance.ts:169` (two say "KB") |
| Percent | `4.2%` metrics · `42%` capacity | `formatPercent` / `formatPercentWhole` | 5 inline `toFixed()`, e.g. `vitals-panel.tsx:131`, `monitoring-view.tsx:46` |
| Count | `1 service` / `3 services`; `12 of 340` | `formatCount(n, 'service')` | ad-hoc `=== 1 ? '' : 's'` in 4 files |

Banned outside `lib/format/`: `toLocaleString()`, `Intl.*Format`,
`formatDistanceToNow*`, `toFixed(` for a visible quantity, and any placeholder
other than `—` — enforced by one grep-test, not a review habit.

## Enums → labels

Never render a persisted value. Three surfaces print the slug (`15 F-14`) while
Settings prints `role.label` from the server catalogue (`users-view.tsx:283`), so
one role reads "Admin" on one page and "admin" on another.

```ts
// lib/copy/enums.ts — exhaustive by construction: a new member fails tsc.
export const ENVIRONMENT_KIND_LABELS = {
    stable: 'Stable', preview: 'Preview', ephemeral: 'Ephemeral',
} satisfies Record<EnvironmentKind, string>
```

One map per contract enum (`environmentKind`, `projectRole`, `serviceType`,
`deploymentStatus`, `severity`), each with a `hint` used as `title`/help. That
deletes the `stable = long-lived · preview = …` paragraph at
`EnvironmentFormDialog.tsx:154-158`. `titleCase`/`humanize` remain fallbacks for
unknown server values only (`status.tsx:209`, `breadcrumbs-model.ts:55`).

## i18n: deferred, readiness now

**Not in scope**: `next-intl`/`lingui`, message catalogues, per-locale ICU
plurals, RTL, translated routes and email. This is a single-tenant self-hosted
console; UTC + `en-US` is a hydration decision (`date.ts:24-27`), and API error
strings would stay English anyway. Free while files are open: all sentences in
`lib/copy/` or the deck, never built by concatenation; locale and zone as two
constants in one file (`date.ts:30-31`); jargon in `<Term>` help prose only.

## Copy that lies — fix the sentence or land the feature

| Claim | Where | Truth | Decision |
|---|---|---|---|
| "Invitation sent" | `team-view.tsx:158` | No mail transport; the link is the only delivery (`invite-user-dialog.tsx:34-37`) | **Copy**: copyable link, "Invitation link copied" (`15 F-10`) |
| "Not enforced yet" on enforced rows | `maintenance-view.tsx:384-388`, `_utils/maintenance.ts:26` | Two rows are enforced | **Copy**: render `row.enforced` (`10 F3`) |
| "Your email … cannot be changed here" | `profile-form.tsx:217-221` | The next card changes it | **Copy**: link it (`10 F15`) |
| Metadata: "profile, **password** and preferences" | `settings/account/page.tsx:51-107` | No password change UI | **Copy** now, feature later (`10 F2`) |
| "Export all matching" | `audit-view.tsx:250` | Drops `targetId` | **Bug**, not copy (`15 F-01`) |
| "Resume it to deploy here" | `deployments-view.tsx:530-543` | No pause/resume control | **Feature** (`07 P02`) |
| "Ownership is transferred, never reassigned" | `MembersTable.tsx:147-162` | No transfer control | **Feature** (`07 P10`) or delete |
| "Continue to dashboard" on remote join | `setup-wizard.tsx:518-522` | No credentials after join | **Copy**: "Go to sign in" (`11-16`) |
| "Retry" resets the wizard; `v1.0.0`; "SQLite registry" | `setup-wizard.tsx:309-316,355,520` | Wipes state; hardcoded version; false on remote | **Behaviour** (`11-01`) + **Copy** (`11-16`) |
| "Switch" column; `what&apos;s` | `services-view.tsx:403`, `progress-step.tsx:578` | No toggle; entity in a JS string | **Copy**: "Status", `'` (`15 F-13`) |

## Destructive actions (what to delete)

1. **Three relative-time renderers** — keep the 30 s ticker around
   `formatRelative`; delete `_components/relative-time.tsx`,
   `docker-relative-time.tsx`, `network-copy.tsx:130-141` (`15 F-11`).
2. **Three `formatBytes` and two duration helpers** — a factual disagreement
   ("KB" vs "KiB"), not a style one. Items 1–2 are one-import changes covered by
   formatter tests; land the promoted functions first.
3. **The enum help paragraph** at `EnvironmentFormDialog.tsx:154-158`.
4. **Jargon in labels**: "Go to admin system" → "Go to Settings"
   (`keyboard-shortcuts.tsx:28-50`), "Limit" → "Events shown"
   (`audit-view.tsx:206-210`), "Name (stored in user.role)" → "Name" + help
   (`role-dialog.tsx:121`).
5. **Ticket IDs from prose**: `PROJ-023`/`authSecretRef`
   (`secrets-view.tsx:87,112`, `StepProvider.tsx:482`), `PROJ-021`
   (`environment-view.tsx:606`). Operators are not the issue tracker (`07 P04`).
6. **The project Secrets tab** until the store ships (`07 P04`) — a tab whose copy
   says "nothing is stored" is a standing apology.
7. **`titleCase` as a label source** — it yields "Github", "Google Dns" against
   the rail's "GitHub", "Google Cloud DNS" (`02 N6`).

## New capabilities

| # | Capability | Value | Data/API | Effort | Depends on |
|---|---|---|---|---|---|
| C1 | **Glossary + banned-synonym check** — `lib/copy/glossary.ts`; one test greps JSX for the banned column | The four-names-per-route class cannot return | none | S | — |
| C2 | **Exhaustive enum maps** (`satisfies Record<Enum, string>`) | A new enum fails the build, not prints a slug | none | S | — |
| C3 | **Format ownership test** — fails on `toLocaleString`/`formatDistanceToNow`/`toFixed(` outside `lib/format` | One clock, one size, one age | none | S | C1 |
| C4 | **Copy deck as review artifact** — `docs/COPY.md`, PR asks "changed a deck row?" | Titles/actions/empties stop being re-invented | none | S | route list |
| C5 | **Failure copy keyed by error code** — `errorCopy(code)` replaces regexing `error.message` | Unverified email, rate limit, banned account each get a next step | codes already returned | S | `11-05` |
| C6 | **`<Term>` inline definition** | "mesh", "ingress", "swarm" learnable in place | none | S | C1 |
| C7 | **`docsHref(path)` + docs link in every empty/error secondary action** | Today docs are linked only from the public nav (`MainNavigation.tsx:33`) | docs URL env exists | S | — |
| C8 | **Document titles from one table** — `ROUTE_LABELS` + `pageMetadata` on the layouts that lack it | Kills "Deployer" ×74 and `Settings · Deployer` ×4 | none | S | `02`, `25` |

## Implementation plan

**P0 — stop the lies (1 day).** Invite toast, retention badge, email copy,
"Switch", `&apos;`, `v1.0.0`: one edit each, no decision.

**P1 — one formatter (2–3 days).** `lib/format/quantity.ts` (`formatBytes`,
`formatDuration`, `formatPercent`, `formatCount`) and `lib/format/relative.ts`;
migrate 4 byte, 3 duration, 5 percent, 4 age sites, delete duplicates. Accept:
banned calls appear only under `lib/format/`.

**P2 — vocabulary (2–3 days).** `lib/copy/{glossary,enums,errors}.ts`; migrate
environment kinds, project roles, `service.type`, `statusLabel`, breadcrumbs;
delete jargon. Accept: no `{x.type}`/`{x.kind}`/`{x.role}` in JSX; C2 passes.

**P3 — deck + gates (2 days).** `docs/COPY.md`, the banned-term and format tests,
`pageMetadata` for `projects/[projectId]`, `services/[serviceId]`, `docker`,
`admin`, and leaf layouts for `settings/{roles,audit,secrets,approvals}`.

**P4 — help (2–3 days).** `<Term>`, `docsHref`, docs actions on the 12 empty/error states with no way forward.

## Acceptance criteria

1. The banned glossary column returns zero hits in JSX text.
2. Each formatter has one definition; no UI file calls `toLocaleString`,
   `formatDistanceToNow*` or `Intl.*Format`.
3. A new member in `environmentKindSchema` fails `tsc` until its map covers it.
4. All 65 dashboard pages have a unique title matching their `PageHeader`;
   "Deployer" alone appears only on the root.
5. The 20 deck rows match shipped strings; a changed title/action/empty state
   updates a row, and no sentence names a capability that does not exist.

## Open questions

- Is "Command center" the product's word? Rail, H1 and title disagree
  (`navigation.ts:146`, `page.tsx:39,79`); one must lose.
- Does "Node engine" survive, or is the area just "Docker"? Our vote: group "Node
  engine", items "Containers/Images/Volumes/Networks/Logs/Terminal/Activity".
- Is the platform person "user" and the project person "member"? That decides
  the invite copy. Will a second locale ever exist? If yes, shape C1 as ids now.
- Who owns a new string — the surface designer or a content owner with veto?
  Without an owner, C1 is the same drift plus a lint warning.
