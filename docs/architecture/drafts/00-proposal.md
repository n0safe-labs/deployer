# Proposal: settings, inheritance, environments and setup-first

Merges the four drafts in this folder. Nothing here is built yet. Where the drafts disagreed, this says which one wins and why.

## The four moves

| # | Move | Draft | One sentence |
|---|---|---|---|
| 1 | **Narrowing** | 01 | Any group can restrict which choices exist below it for any select, number, duration or toggle. Restrictions intersect down the tree and only ever narrow. |
| 2 | **Settings UI** | 02 | No accordions. Settings become seven task pages of at most six one-line rows; one state marker; a ladder popover shows every level; the environment lens is one header pill. |
| 3 | **Environments** | 03 | A group starts with one environment, `production`. Everything else is optional and named by you. Kinds shrink to a two-value tier: `production` or `other`. |
| 4 | **Setup first** | 04 | A pure readiness check says what a group still needs. Add service never disables; unmet blockers are fixed inline, or the service is saved as a draft that cannot deploy. |

## How they fit together

- **One entry, three operations (01).** A setting entry at a level carries a value (set), an enforce flag (lock) and an allowed set (narrow). Toggle narrowing is the same as locking, so the UI shows only "Lock" for toggles.
- **Allowed set (01)** = what the schema offers, intersected with every `allow` from the root down to the node, including the node's own. The effective value comes from: highest enforced, else nearest set, else the spec default, else the only allowed choice, else unset. Status is one of ok, defaulted-by-policy, needs-choice, blocked or violation.
- **A value that becomes forbidden (01)** is grandfathered and flagged, never rewritten. One field decides severity: audit, grandfather (default) or block deploys. A lower level may only raise severity.
- **Environments feed everything else (03).**
  - Kind-scoped settings become scoped by tier or by name (name beats tier beats everywhere).
  - The environment lens in the UI (02) becomes Everywhere, Production, Other, or one named environment.
  - Narrowing entries (01) take the same scope and intersect with unscoped ones, so scoping can never escape a limit.
  - Approvals and access limits key on the production tier.
- **Setup first (04) builds on environments (03).** The root is created with `production`, so "an environment exists" is met from the start. It can become unmet only if someone removes it, and then it blocks.
- **Previews with only production (03).** The baseline is "auto": the last non-production environment, otherwise production in a forced safe mode (read-only or partitioned data, preview-only secrets, jobs and webhooks off, sign-in protection, a visible warning).

## Where the drafts disagree, and the call

| Conflict | Call |
|---|---|
| 04 lists "environment exists" as a blocking requirement; 03 says it always exists. | Both hold: it is a requirement that is met by default and blocks only if removed. |
| 03 says Add service gets a step 0 when no environment exists; 04 says the sheet is never disabled and fixes blockers inline. | 04 wins. Step 0 is just the first inline fix. |
| 02 keeps lens by environment kind; 03 removes kinds. | 03 wins. The lens uses tier or name. 02's pill and "N differ by environment" indicator stay. |
| 02 deletes the per-kind disclosures in the providers panel; 01 moves provider allow-lists onto each consumer key. | Compatible. The allow-list sits beside the provider's own row as a "Limit choices" control, backed by the new `allow` field. |
| 03 hides `@production` and the matrix with one environment; 04 and the graph use instance ids. | Ids never change. Only the display hides them. |

## Build order (each step shippable and testable alone)

1. **Pure models with specs, no UI:** the new entry shape and resolver (01), tier vocabulary and migration helpers (03), the readiness function (04). The dashboard keeps working because the old shapes are accepted.
2. **Environments (03):** one-environment default, presets fixed, tier everywhere, previews safe mode. This unblocks the rest.
3. **Setup first (04):** setup card on the group overview, inline fixes and draft in Add service, "Needs attention" from readiness.
4. **Settings UI (02):** new row and ladder, seven task pages, lens pill, deletions.
5. **Narrowing UI (01):** narrow editor, "Why this value?", violations list.
6. **Backend contract changes** for tier, `allow`, `onViolation`, draft services and violations, with the old fields accepted for one release.

## Decisions that are the owner's

See the questions asked alongside this document. Each draft also lists its own open questions with a recommended answer; the ones that change what gets built are collected there.

## Decisions (owner, this session)

1. **Environments:** one environment, `production`, by default; the kind vocabulary becomes a tier, `production` or `other`; names are free.
2. **Setup gate:** Add service never disables. Unmet blockers are fixed inline, or the service is saved as a draft that cannot deploy.
3. **Settings pages:** served by the platform together with the settings (`SettingsSchema.pages`), with a bundled copy as fallback. The bundled copy has seven task pages.
4. **Violations:** a service that breaks a restriction above it always blocks deploys (no audit-only or rewrite mode, so no `onViolation` field).
