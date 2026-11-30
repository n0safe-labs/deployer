# Draft 01: Inheritance and narrowing of choices

Status: DRAFT for owner decision. Scope: the settings cascade on the tree of groups and services. Code today lives in `apps/dashboard/src/domains/tree/`; the wire contract in `packages/contracts/project/modules/group/`.

Request in one line: a group must be able to restrict WHICH CHOICES are available below it for ANY select, multiselect, number, duration, toggle, text or map setting (not only providers), restrictions can only narrow as they go down, and the user must always see where a value or a restriction comes from.

---

## 1. Problem and what is wrong today

What exists (verified in code):

- `settings.ts` `resolveSetting`: a key has one value per level (`SettingEntry.value`), plus `enforced`. Modes `override | default | merge`. The highest enforcing level wins; otherwise nearest wins. That is "set" and "lock", nothing else.
- Narrowing exists for ONE case. `providers.allow.<kind>` are ordinary list settings (`catalog.ts` lines 29-33, `default-schema.ts` lines 41-45). `schema/availability.ts` has a hardcoded special case: `allowedProviderIds` (intersects the lists of every level) and `narrowByAllowLists`, called only from `optionsFromSource` when `source.kind === 'provider'`.
- Every other select (`releases.rollout`, `source.builder`, `runner.engine`, `placement.regions`, `routing.middlewares`, `previews.ttl`, roles, owners) has `source.kind` of `static`, `regions`, `roles`, ... which ignore any ancestor restriction. `optionRules` only disable an option based on a condition on other settings, and are defined by the schema author, not by a group owner.
- Concrete defects:
  1. Narrowing is a key naming convention (`providers.allow.` prefix) and only works through the provider source. Adding "only rolling and canary" means a new key plus new special-case code per control. Does not scale.
  2. `enforced` on a list `override` key (the allow-list itself) locks the list but does not say "you may pick any subset". There is no way to say "choose 1 of these 2" for a value that is not a provider.
  3. `validateValue` (select) checks the option list only. Nothing validates numbers or durations against an ancestor's tighter range. `strictWhen` is a one-off hack for two booleans.
  4. A descendant that already holds a value that is later excluded is not detected anywhere. `resolveSetting` would still return it.
  5. If the inherited default is outside a (future) allowed set there is no defined result.
  6. The UI shows one provenance chip (`provenance-chip.tsx`, `Resolved.fromNodeId`) and a `Layer[]` that is not rendered as a ladder; narrowing and locks are not visible at all.
  7. The two sources of truth for "what may I pick" (`optionsOf` and `allowedProviderIds`) already diverge from the contract-level schema, which cannot express narrowing.

Goal: one concept, applied uniformly, evaluated in one pure function that dashboard, specs and platform share.

---

## 2. Research: how others model "allowed values" and "enforced"

| System | Allowed values | Inheritance | Enforce | What to borrow | What not to borrow |
|---|---|---|---|---|---|
| GCP Organization Policy constraints | List constraints: `allowed_values` / `denied_values`, `allValues`; boolean constraints: enforced true/false | Policy on org/folder/project. `inheritFromParent` true merges (union of lists), false REPLACES the parent policy | Boolean `enforce`; `dryRunSpec` evaluates a policy and only logs violations | Dry-run mode (our `audit`); policy attached to a node and applied to the subtree; violations reported, not silently fixed; existing resources are NOT mutated when a policy lands (grandfathered, flagged) | Replace/merge toggle: union-merge lets a child widen, which breaks "only narrow". Deny-lists on top of allow-lists (two concepts). |
| Azure Policy | `allowedValues` on a parameter; effects: audit, deny, modify | Assignment at management group / subscription / resource group, scope exclusions | Effect `deny` vs `audit` | Effect ladder audit -> deny; compliance report per scope ("non-compliant resources") | Exemptions with expiry in v1 (later); policy-as-code expression language |
| AWS SCPs | Guardrail: maximum permissions, never grants | Intersect down the OU tree (a child can only reduce what the parent leaves) | Always enforced | The mental model: a restriction is a ceiling, effective = intersection down the path. Exactly our rule. | Deny-by-default JSON policy language; the fact that SCPs do not report existing violations |
| Kubernetes admission (ValidatingAdmissionPolicy, Gatekeeper/Kyverno) | CEL / Rego rules; `validationActions`: Deny, Warn, Audit | Cluster or namespace selectors, no tree | Deny at write time | The three actions Deny / Warn / Audit, and that admission only checks NEW writes while audit scans existing objects (our strategies) | Arbitrary expressions. We stay declarative: sets and ranges only |
| Terraform Cloud / Spacelift policies | Sentinel/OPA run on a plan; enforcement levels advisory / soft-mandatory / hard-mandatory | Policy sets attached to workspaces or stacks (labels), not a tree | Enforcement level per policy | Named enforcement levels and a human reason on failure; "soft" = overridable by an authorised person (our open question) | Code-as-policy; attachment by label |
| GitLab group settings | Instance/group "allowed" lists for some features (visibility levels, import sources, protocols allowed) | Child inherits and "lock" prevents children from overriding (`lock_*_setting`); only checkbox sets, restricted choices exist for a handful | Lock flag per setting | The two-state UX per setting: "inherited / set here" with a lock icon and "locked by group X"; visibility-level narrowing: a subgroup cannot be more permissive than parent | Per-feature ad-hoc locks with no shared model |

Take-aways: (1) restriction = ceiling that intersects down (SCP, our existing providers rule); (2) enforcement level audit/warn/deny, with dry-run before turning on (GCP, Azure, k8s); (3) never mutate existing values when a policy lands, report them (GCP, k8s audit); (4) per-setting lock icon and "locked by" text (GitLab); (5) no expression language.

---

## 3. Proposed model

Three operations on a setting at a level, all optional, stored on one entry. A fourth idea (approval to override) is explicitly NOT in v1.

| Operation | Field | Meaning | Affects |
|---|---|---|---|
| Set | `value` | A value for this level (mode decides how it combines) | This node and below, per mode |
| Enforce (lock) | `enforced: true` | The value is fixed: nothing below may change it | Below. The level itself can still change it |
| Narrow | `allow` | The choices permitted for this node and everything below it | This node and below |

Approval / lock overrides (a lower group asks and is granted an exception) are out of v1. Reason: it needs an identity workflow, expiry and audit trail, and adds a fourth concept. Interim answer is: the owner of the narrowing group edits `allow`. See open question 4.

### 3.1 Vocabulary

- Universe U(node, key): the options the control could offer at all: the option source (static list, connected providers, regions, roles...) after `optionRules`. Unchanged from today.
- Allowed set A(node, key): U intersected with every `allow` on the key found at levels root..node INCLUSIVE (and with the env-kind scoping described below). The node's own `allow` constrains its own value (a group cannot hold a value its own policy forbids).
- Candidate layers: the entries with a `value`, root first, as today.

### 3.2 Narrowing rules (what a level may write)

An `allow` written at level L must be a subset of A(parent(L), key). The editor offers only those options and the validator rejects anything else. So narrowing can only shrink. A level cannot widen; the only way to widen is to edit the level above (or ask its owner). A level may also write the same set as inherited (no-op, stored only if the owner wants the explicit statement; the UI offers "Inherit" instead).

An `allow` must not exclude a value that is enforced at or above L for this key (an enforced value is permitted by definition). Validator message: "Group X enforces rolling here; it must stay allowed."

An `allow` set is never empty. If the universe shrinks later so A is empty (provider disconnected) the setting becomes "no choices available" (status `blocked`, section 3.4), never a silent pass.

### 3.3 Order of evaluation (resolution)

```
resolveSetting(state, nodeId, key, envKind) =
  1. U      = option universe (source, optionRules)
  2. A      = U intersect allow(root) intersect ... intersect allow(node)        // allowed set
  3. order  = layers with a value; enforced-highest first if any layer is enforced, else nearest first
              (merge keys: all layers, root first)
  4. winner = first layer in `order` whose value is permitted by A
  5. else   = spec.default if permitted by A
  6. else   = the single member of A if |A| == 1  (source: policy)
  7. else   = no value (status: needs-choice)
  Every layer skipped in 4 because it was NOT permitted is reported as a Violation (section 5)
  with the level whose allow excluded it.
```

Subtleties:

- Enforce vs allow: an enforced value wins over nearer values (as today). If the enforced value is itself not permitted by A (an `allow` added above it later), it is skipped like any layer and reported; this is a hard violation (see 3.5).
- Skipping vs grandfathering: step 4 means the effective value falls back to the next permitted layer, which can change what runs at the next deploy. That is wrong for running services, so the resolver returns BOTH `value` (effective, policy-applied) and `storedValue` (what the node holds). The deploy path uses the effective value only when `onViolation = 'block'` is not set... precisely: see 3.5. The default is: stored value stays effective (grandfathered) and is flagged. Resolution therefore has one more input: the `onViolation` of the excluding policy. Table:

| `onViolation` on the excluding `allow` | Effective value for a node whose own/inherited value is excluded | Writes | Deploys |
|---|---|---|---|
| `audit` | Stored value (unchanged) | Allowed, shown as "would violate" | Allowed |
| `grandfather` (default) | Stored value stays in effect until someone edits it | New writes of an excluded value rejected; existing value flagged | Allowed, with a warning on the service |
| `block` | Stored value kept but marked unusable: a deploy that depends on it is refused | Rejected | Refused for that service until fixed |

  Steps 4 to 7 above (fall back to the next permitted layer) apply to INHERITED defaults and to "needs a value" cases (an inherited `default`-mode value that is excluded is skipped, because nobody chose it for this node). An explicit value stored on the node itself is never silently replaced: it is the thing that is flagged. Rule 11 and 12 pin this down.

- A `default`-mode value above that is excluded is skipped (the child never chose it). An `override`-mode value stored on the node itself is "chosen" and is grandfathered.

### 3.4 Status of an effective value

`Resolved.status`: `ok | defaulted-by-policy | needs-choice | blocked | violation`.

- `defaulted-by-policy`: value came from step 6 (single allowed member) or step 5 default replaced because another was excluded.
- `needs-choice`: A has more than one member, nothing permitted is set. Not an error for a group (it is just unset); for a service, deploy readiness asks the user to choose.
- `blocked`: A is empty.
- `violation`: effective value (kept per 3.3 table) is outside A.

### 3.5 Violations vs "what if a descendant already holds a now-forbidden value"

Decision: GRANDFATHER and FLAG by default. Never rewrite data silently, never reject the narrowing itself (GCP and k8s behaviour). The narrowing editor shows an impact preview before save ("2 services and 1 group hold `blue-green`") and the owner picks `onViolation`. Details in section 5.

### 3.6 Per control type

| Control | `allow` shape | Intersection | Validation of a value | Notes |
|---|---|---|---|---|
| select | `{ kind: 'values', values: string[] }` | set intersection | value in A | Also covers provider, region, role, owner, environment-kind sources (the id is the value). One mechanism replaces `providers.allow.*`. |
| multiselect | `values` | set intersection | every item in A; `max` still applies | For `merge` keys the allow limits what each level may ADD. Items contributed above the narrowing level are not retroactively removed (they stay as inherited, shown as "inherited, outside this level's allow" only if the level itself excludes them, which the editor forbids unless the item is enforced above). |
| number | `{ kind: 'range', min?, max? }` | min = max(mins), max = min(maxes); empty range is refused | min <= v <= max, plus control `step` | Control `min/max` are the outer bounds. |
| duration | `range` in the unit-normalised value (minutes) | same | same | UI shows `24h` but stores `{min: 60, max: 10080}`, in minutes. |
| toggle | `values` of booleans: `[true]` or `[false]` | intersection | value in A | `[true]` = "on only". If no value is set, effective = the sole allowed member (3.3 step 6). Differs from enforce: it does not occupy a value layer, a descendant can still set it explicitly (to the permitted value). In the UI a toggle shows ONE control "Lock to on / off", which writes `enforced + value` when the owner wants it fixed here, and `allow` only when they want "may be on". Decision: for toggles, offer enforce only, and keep `allow` on the wire for completeness (it is what enforce implies). `strictWhen` becomes `allow` automatically: a stricter value locks `allow = [strictWhen]` downward. |
| text with `format` | `{ kind: 'match', patterns: string[] }`; patterns are exact strings or a single leading wildcard (`*.example.com`) | A child pattern must be covered by a parent pattern (exact is covered by a matching glob; `*.a.example.com` by `*.example.com`) | value must match at least one pattern at EACH level that has one (AND across levels, OR within a level) | Only for formats where it makes sense: domain, hostname, email, url-pattern. `cidr`: `{ kind: 'match' }` with CIDRs means "inside one of these ranges" (v1.1, see Open questions). |
| map | `{ kind: 'keys', keys: string[] }`; trailing `*` allowed (`APP_*`) | keys covered by parent keys | every key of the value matches an allowed key at every level | Only keys are restricted, values stay validated by `valueKind`. `merge` mode: the allow limits what each level may add. |
| lists with `max` | n/a | | | `max` stays in the control. A level may lower `max` via `range` on count (v2, not in v1). |

Environment scoping: an `allow` entry carries `envKind` like any entry. `allow` with `envKind = production` applies only when resolving for production, an unscoped `allow` applies to all kinds, and the two are INTERSECTED (unlike values, where a scoped entry replaces an unscoped one). Reason: a narrowing must never be escapable by scoping.

---

## 4. Data model

### 4.1 Dashboard types (`apps/dashboard/src/domains/tree/types.ts`, `schema/types.ts`)

```ts
/** What may be chosen. One shape per control family; always a SUBSET of what the level above allows. */
export type Allow =
    | { kind: 'values'; values: string[] }                 // select, multiselect, toggle ("true"/"false")
    | { kind: 'range'; min?: number; max?: number }        // number; duration in minutes
    | { kind: 'match'; patterns: string[] }                // text with format
    | { kind: 'keys'; keys: string[] }                     // map keys

export type OnViolation = 'audit' | 'grandfather' | 'block'

export interface SettingEntry {
    id: string
    nodeId: string
    key: string
    /** Null for an entry that only narrows and/or locks (a "constraint-only" entry). */
    value: SettingValue | null
    enforced: boolean
    envKind: EnvKind | null
    /** Null = this level does not narrow. */
    allow: Allow | null
    /** What happens to existing values this `allow` excludes. Ignored when `allow` is null. Default 'grandfather'. */
    onViolation: OnViolation
}
```

Rationale (extend entry, not a separate entity): same address (node, key, envKind), same history/undo, same wire table, one row in the UI. Constraint-only entry means `value === null`. Invariant: `value !== null || allow !== null` (else delete the row). `enforced` with `value === null` is invalid.

Schema additions (`SettingSpec`):

```ts
export interface SettingSpec {
    ...
    /** Whether a group may narrow this setting. Default: true for select, multiselect, number, duration, toggle; false for text and map unless set. */
    narrowable?: boolean
}
```

New resolver output (`settings.ts`):

```ts
export interface Resolved {
    key: string; mode: KeyMode
    value: SettingValue | null          // effective
    storedValue: SettingValue | null    // what the winning layer holds before policy
    fromNodeId: string | null
    locked: boolean; enforcedBy: string | null
    status: 'ok' | 'defaulted-by-policy' | 'needs-choice' | 'blocked' | 'violation'
    allowed: ResolvedAllow | null       // A(node, key), null = no narrowing
    ladder: Rung[]                      // every level root..node, see below
}
export interface Rung {
    nodeId: string
    value: SettingValue | null
    enforced: boolean
    allow: Allow | null                 // as written at this level
    allowedAfter: ResolvedAllow | null  // cumulative A after this level
    winner: boolean                     // this rung decided the effective value
    skipped: { reason: 'excluded' | 'shadowed' | 'not-chosen'; byNodeId: string | null } | null
}
```

`Layer` is replaced by `Rung` (it already covers every level that took part; the ladder includes levels with nothing set so the UI can show them).

### 4.2 Wire contract (`packages/contracts/project/modules/group/index.ts`)

`groupApplySchema.settings` and `groupTreeSchema.settings` already reuse `groupSettingSchema`, so adding fields there covers apply and tree reads. Exact new fields:

```ts
export const groupAllowSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('values'), values: z.array(z.string()).min(1) }),
    z.object({ kind: z.literal('range'), min: z.number().optional(), max: z.number().optional() })
        .refine((a) => a.min !== undefined || a.max !== undefined),
    z.object({ kind: z.literal('match'), patterns: z.array(z.string().max(253)).min(1) }),
    z.object({ kind: z.literal('keys'), keys: z.array(z.string().max(64)).min(1) }),
])
export const groupOnViolationSchema = z.enum(['audit', 'grandfather', 'block'])

export const groupSettingSchema = z.object({
    id: z.uuid(),
    groupId: groupIdSchema,
    key: z.string(),
    value: groupSettingValueSchema.nullable(),          // CHANGED: was required
    enforced: z.boolean(),
    envKind: ...nullable(),
    allow: groupAllowSchema.nullable().default(null),   // NEW
    onViolation: groupOnViolationSchema.default('grandfather'), // NEW
})

// groupSettingInputSchema (setSetting): same three changes; value becomes nullable().default(null),
// with a refine: value !== null || allow !== null.
```

New read endpoint (violations, section 5): `groups.violations` input `{ groupId?: groupIdSchema, includeAudit: boolean }`, output `{ items: GroupViolationView[] }`.

`settings-schema.ts`: `settingSpecSchema` gains `narrowable: z.boolean().optional()`; `settingsSchemaSchema.version` bumps to 2 (additive; old dashboards ignore `narrowable`, old servers reject nothing because the new fields have defaults).

The platform validates every write with the same function as the dashboard (`validateWrite` extended), so the apply cannot store a widening or an empty allow.

### 4.3 Migration of `providers.allow.*`

Legacy: entry `{ key: 'providers.allow.dns', value: ['cf','route53'] }` at node N. A provider kind feeds several keys, so the migration copies it:

| Legacy key | New `allow` placed on |
|---|---|
| `providers.allow.dns` | `domains.dnsProvider` |
| `providers.allow.registry` | `providers.registry` |
| `providers.allow.git` | `providers.gitHost` |
| `providers.allow.secrets` | `providers.secretManager` |
| `providers.allow.notification` | `operations.alertChannel` |

Each becomes `{ nodeId: N, key: <target>, value: null, enforced: <legacy enforced>, allow: { kind: 'values', values }, onViolation: 'grandfather' }`. Then the legacy rows and the five `KEYS` / specs are deleted. Rule: a legacy `enforced: true` allow-list becomes the same allow plus nothing else (enforcing a set has no meaning now; the allow is already a ceiling below). `providers.allow.certificate` (kind exists, no catalog key) is ignored. Where the UI shows "providers allowed below" in the Providers section, it stays as one shortcut row ("Allowed providers") that writes `allow` onto every setting whose source is that provider kind, via `settingsFedBy(providerKind)` derived from the schema (so a new consumer is covered automatically). Migration runs once: dashboard store version bump in `store.ts` (browser-held groups) and a server migration for `groups.apply` rows. Idempotent: rows already having `allow` are skipped.

---

## 5. Violations

A violation is a stored value or an inherited value in effect for a node that is excluded by the allowed set, attributed to the policy that excludes it.

```ts
export interface Violation {
    nodeId: string            // the group or service that holds or inherits the excluded value
    holderId: string          // the node whose entry holds the value (may be an ancestor, then many nodes inherit it)
    key: string; envKind: EnvKind | null
    offending: string[]       // the excluded values, or the key/value text for range/match
    policyNodeId: string      // "the policy of group X"
    policyEntryId: string
    onViolation: OnViolation
    since: string | null      // platform: when first detected
}
```

How it is reported: pure `findViolations(state, scope?)` (new `policy.ts`) walks every node and compares each node's effective stored value against A. The platform exposes the same result as `groups.violations`. Surfaces: policy badge on the group header and tree rows ("2 violations"); a "Policy" tab listing violations by policy group; on the setting row the chip "Outside X's policy: blue-green"; on a service the deploy-readiness panel (draft 13 preflight) as warning or blocker.

Three strategies (chosen per `allow`, field `onViolation`, escalation-only below: a lower level can set a stricter one, never a looser one):

| Strategy | Existing values | New writes | Deploy | Use when |
|---|---|---|---|---|
| `audit` (dry run) | Untouched, listed as "would violate" | Allowed, banner "would be refused once enforced" | Allowed | Trying a policy; GCP dry-run |
| `grandfather` (default) | Untouched, flagged | Excluded value refused | Allowed, warning | Normal rollout of a rule |
| `block` | Untouched, flagged as blocking | Refused | A deploy of a service in violation is refused with the reason | Compliance, security |

Never auto-migrate or rewrite. Fixing a violation is an explicit action: "Change to an allowed value" offers the allowed options (and, for a violation inherited from a group above, jumps to that group).

---

## 6. UI

### 6a. The inheritance ladder on a setting row

Row collapsed: value, a chip for where it comes from, a lock icon when locked, a funnel icon with a count when narrowed. Expanded, the ladder:

```
Rollout strategy                                   [ Rolling v ]   Why this value?
  checkout-api (service)  <- you are here        set here      Rolling
  payments                                       -              inherited
  acme (company)            [funnel] Narrows      allow: Rolling, Canary           <- policy
  _root (platform)                               -              -
Effective: Rolling   ·   Allowed here: Rolling, Canary   ·   From: payments

Legend:  [*] winner   [lock] enforced   [funnel] narrows choices   (x) skipped
```

More complete (a locked and narrowed case), one rung per level from the company down, winner highlighted with `>>`:

```
Region                                              (multiselect, merge)
 level               value          narrows                lock
 platform            -              -                      -
 acme (company)      eu-west        -                      [lock] enforced
 acme / payments     +eu-central    allow: eu-west,        -
                                          eu-central, us-east
>> acme / payments / checkout   +us-east   allow: eu-west,   -      <- decided last
 checkout-api        (inherits)     (same as above)        -
Effective: eu-west, eu-central, us-east
Allowed below: eu-west, eu-central, us-east
```

Skipped rungs are shown struck through with the reason ("skipped: excluded by acme"). Rungs with nothing set are collapsed to one line "3 levels set nothing".

### 6b. "Narrow choices" editor (select example, group `acme / payments`)

```
Narrow choices: Rollout strategy                         [x]
Everything in "payments" and below can only use the checked options.
  [x] Rolling           Replace copies one at a time.
  [ ] Recreate          Stop the old version, then start the new one.
  [x] Canary            Send a small share of traffic first.
  [ ] Blue and green    -
  --- not available, narrowed above ---
  [-] Immediate         Narrowed by "acme"  (cannot be re-enabled here)
Impact if you save
  2 services and 1 group hold "Blue and green" (list...)
  When a value is excluded:  (o) Keep it and flag it   ( ) Only report (dry run)   ( ) Block deploys
[Cancel]                          [Reset to inherited]        [Save narrowing]
```

Options excluded above are disabled, with the group name as a link. At least one option must stay checked; "Save" is disabled with the reason if not. Number/duration: two inputs "No less than / no more than" prefilled with the inherited bounds; text: list of patterns; map: list of allowed key names.

### 6c. "Why this value?" popover

```
Rollout strategy on checkout-api = Rolling
1. Options offered by the platform:  Rolling, Recreate, Blue and green, Canary
2. Narrowed by acme:                 Rolling, Canary, Recreate      (removed Blue and green)
3. Narrowed by payments:             Rolling, Canary                (removed Recreate)
4. Values: payments set "Rolling"; checkout-api sets nothing
Result: Rolling  - from payments (nearest level that set a value)
Not locked.  Can be changed here to: Rolling, Canary.
[Open payments settings]   [Copy explanation]
```

If a violation: a red line "checkout-api holds Blue and green, which payments' policy no longer allows. It keeps running (grandfathered). Change it." The text is generated from `Rung[]`, the only source, so the popover, ladder and tests agree.

---

## 7. Rules (testable)

1. An `allow` written at level L must be a subset of A(parent(L), key); a write that is not a subset is rejected.
2. A(node, key) is the intersection of the universe and every `allow` for key on levels root..node inclusive, applying unscoped entries and the entry of the resolved `envKind` (intersected, not replaced).
3. An `allow` may not be empty (values/patterns/keys at least 1; range at least one bound, min <= max). If the universe makes A empty at read time, status is `blocked`, not an error.
4. A level cannot widen. No operation widens a set below; only editing a higher level can.
5. An `allow` cannot exclude a value enforced at or above its level.
6. An enforced value must be in A(node) at write time or the write is rejected.
7. Enforce keeps today's semantics: highest enforcing level wins, nothing below can change it, the level itself can.
8. Resolution order is: universe, allowed set, then enforced-highest or nearest layer, then default, then sole member of A, then unset.
9. A winning layer must be permitted by A; otherwise it is a violation (rule 11/12) and resolution proceeds as those rules say.
10. If the effective default is outside A, the default is ignored; if |A| = 1 the effective value is that member (status `defaulted-by-policy`); otherwise unset (`needs-choice`).
11. An inherited value that the node did not choose (a `default`-mode layer from above, or a value stored on an ancestor) and that is excluded by `allow` at a level at or below its holder is skipped, and resolution falls back to the next permitted layer.
12. A value stored ON the node itself that is excluded stays in effect (grandfathered) according to `onViolation`, and is reported; it is never silently replaced.
13. Saving an `allow` never modifies other entries. It only produces violations.
14. New writes of an excluded value are rejected when `onViolation` is `grandfather` or `block`; accepted with a warning when `audit`.
15. A level may raise `onViolation` severity of an inherited policy (audit < grandfather < block) by writing the same-or-narrower allow with a stricter setting; it cannot lower it. The effective severity of a violation is the maximum over the policies that exclude it.
16. `merge` keys: `allow` limits what a level may add. It does not remove items contributed above the narrowing level.
17. Number and duration `allow` ranges intersect as max(min), min(max); a child range outside the parent range is rejected.
18. Text `allow` patterns: a child pattern must be covered by a parent pattern; a value must match at least one pattern at every level that has patterns.
19. Map `allow` keys: every key of a merged value must match an allowed key at every level that has keys; values are still validated by `valueKind`.
20. A toggle with `allow = [x]` and no value set resolves to x; toggle narrowing is offered in the UI as enforce.
21. `strictWhen` is expressed as `allow = [strictWhen]` on descent when a level sets the stricter value with `enforced`; legacy behaviour (tighten-only) is preserved by this rule.
22. `narrowable: false` settings reject any `allow`.
23. An entry has `value !== null || allow !== null`; `enforced` requires `value !== null`.
24. `findViolations` is pure and deterministic; the same tree, key and context give the same list, ordered by (policy group depth, node path, key).
25. Moving a node re-evaluates violations in its new lineage; the move dialog lists violations it would create (as `moveProblem` does for other conflicts) but does not forbid the move unless the policy is `block`.
26. Deleting a group removes its entries, so any violation attributed to it disappears; no value is changed.
27. The platform's `groups.apply` rejects what the dashboard validator rejects (same function).

---

## 8. Edge cases

1. Narrowing excludes the inherited default of a `default`-mode key: default skipped; if |A| = 1 it becomes the value (policy), else unset. The row says "No default fits the allowed choices. Choose one."
2. Narrowing excludes the value a service explicitly stores: grandfathered, flagged; the Why popover says so; fixing offers the allowed options.
3. The owner narrows to a set and the same group enforces a value outside it: rejected at write time (rule 6).
4. An ancestor later adds an `allow` excluding an enforced value held by a descendant: violation with strictness `block` forced for enforced values? Decision: no; it follows `onViolation` like any other. The descendant keeps the value; the ancestor sees the list.
5. Provider disconnected so a permitted option leaves the universe: A shrinks; if empty, `blocked`; stored values are not touched; the row explains "the only allowed provider is disconnected" with a link to connect it.
6. Environment scoping: `allow` at `production` only: staging unaffected; an unscoped allow elsewhere intersects with it for production.
7. Compare view (settings by environment): the matrix shows a funnel marker per cell where A differs by kind.
8. A group sets `allow` on a `merge` key whose ancestors already contributed an excluded item: item stays (rule 16); the editor shows it as locked-in "added above".
9. Group-only vs service-only settings (`appliesTo`): an `allow` on a group for a setting only services have is still valid (it is a ceiling for the subtree); the group UI shows "Applies to services below".
10. Two levels narrow to disjoint sets: impossible by rule 1; if it arises from migration or universe change, A is empty and status `blocked` with both policies named.
11. Move a service into a group whose policy excludes its value: allowed with the violation shown unless `block`.
12. Number range later makes the control `step` impossible (range 5-9 with step 10): rejected at write time (no value satisfies both).
13. Unknown option value in a stored allow (option removed from the schema): kept, shown as "(retired option)", counts as excluded for everyone; saving the allow drops it.
14. History / undo: narrowing, and the migration of `providers.allow.*`, go through the same `history.ts` snapshot as any setting write, so undo restores the previous allow.
15. Service with no group policy and a toggle `strictWhen`: unchanged behaviour.

---

## 9. Impacted files in this repo

Paths under `apps/dashboard/src/domains/tree/` unless stated. Files I read fully: types, settings, schema/types, schema/availability, catalog (partly), default-schema (first 150 lines), contracts group module. Files under `components/` I only listed; their changes below are the expected ones and need confirmation when implementing.

| File | Change |
|---|---|
| `types.ts` | `SettingEntry`: `value` nullable, add `allow`, `onViolation`; add `Allow`, `OnViolation`; `KeyDef.strictWhen` documented as sugar |
| `settings.ts` | Rewrite `resolveSetting` per 3.3 (returns `Rung[]`, `status`, `allowed`); extend `validateWrite` for rules 1-6, 14; keep `keepsValue`; drop `Layer` |
| `policy.ts` (new) | `allowedSet(state, node, key, envKind)`, `narrowOptions`, `validateAllow`, `findViolations`, `explain(resolved)` text builder |
| `schema/types.ts` | `SettingSpec.narrowable`; `Availability` gains `because: 'policy'` (setting has no allowed choice) |
| `schema/availability.ts` | Remove `allowedProviderIds` / `narrowByAllowLists` special case; `optionsOf` filters by `allowedSet` for every source and marks excluded options disabled with `reason` "Narrowed by X"; `validateValue` checks range/match/keys against A |
| `schema/default-schema.ts` | Remove `providers.allow.*` specs; add `narrowable: false` to text/map where undesired |
| `catalog.ts` | Delete the five `providers.allow.*` keys; add the "Allowed providers" shortcut as a UI-only row |
| `state.ts` | `setSetting` takes `{ allow, onViolation }`; new `setNarrowing`, `removeNarrowing`; `removeSetting` removes only the value part when an allow exists |
| `store.ts`, `history.ts` | Store version bump and migration (section 4.3); history snapshots unchanged |
| `components/settings/setting-row.tsx` | Funnel icon + count, lock icon, "Why this value?" trigger, ladder in the expanded area |
| `components/settings/inheritance-ladder.tsx` (new) | The ladder (6a) |
| `components/settings/narrow-editor.tsx` (new) | The editor (6b), with impact preview from `findViolations` |
| `components/settings/why-popover.tsx` (new) | The explanation (6c) |
| `components/settings/value-control.tsx`, `use-setting-editor.tsx`, `spec-model.ts` | Controls read `ResolvedOption[]` already narrowed; number/duration inputs clamp to A; `knownOptions` names excluded values |
| `components/settings/compare-matrix.tsx`, `overview.tsx`, `lens.tsx` | Funnel marker per environment cell; policy summary counts |
| `components/provenance-chip.tsx` | Takes `Rung[]`; shows lock/funnel |
| `components/group-view.tsx`, `tree-browser.tsx` | Violation badge; Policy tab |
| `move.ts` | `moveProblem` lists violations the move would create |
| `packages/contracts/project/modules/group/index.ts` | `groupAllowSchema`, `groupOnViolationSchema`, `groupSettingSchema` and `groupSettingInputSchema` fields (4.2); `groups.violations` contract |
| `packages/contracts/project/modules/group/settings-schema.ts` | `narrowable`; schema version 2 |
| Project service (`apps/...` handlers for groups apply/setSetting) | Same validator; migration of `providers.allow.*` rows; violations query |
| `docs/architecture/group-settings-and-access.md` | Replace the "Provider allow-lists" bullet with "Narrowing" and describe the three operations |
| Tests | `tree.spec.ts` plus a new `policy.spec.ts` covering rules 1-27 as table tests |

---

## 10. Open questions for the owner (with my recommended answers)

1. Does a level's own `allow` constrain its own value? Recommend yes (a group cannot hold what its own policy forbids); the narrowing editor still offers the inherited set.
2. Default `onViolation`? Recommend `grandfather`; `audit` is a one-click choice in the editor for dry-run, and `block` is for compliance groups. Do not default to `block`.
3. Narrowing and enforcing a toggle: one concept in the UI ("Lock to on / off") or two? Recommend one: show only "Lock", keep `allow` internal for toggles.
4. Do we need exceptions (a lower group gets a time-boxed waiver of a policy)? Recommend not in v1; add a `waiver` entity (node, entry, reason, expires) in v2 once identity and audit exist. Until then the narrowing owner edits the allow.
5. Text and map narrowing in v1, or only select, multiselect, number, duration, toggle? Recommend ship select-family, number, duration, toggle first (covers every use the owner named); text patterns and map keys as phase 2 behind `narrowable`.
6. Should `Allowed providers` stay a separate row in the Providers section? Recommend yes, as a shortcut writing `allow` onto all settings fed by the kind; every setting also offers "Narrow choices" in its own row so there is one general mechanism.
