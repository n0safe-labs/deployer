# 27 — Settings input audit: service and group

Scope: every input under a service's Settings tab and a group's Settings tab. Question: is a
value typed, is it validated against its own schema, and is it checked against the rest of the
configuration before it is stored?

**Verdict before the fixes: no for both tabs.** The service tab was typed server-side but several
controls had no rules the configuration implies; the group tab validated only the KEY, never the
VALUE, and both forms could emit strings for numeric fields and free text for enum columns. A group
default then flowed to every service below it.

## Where validation actually ran

| Path | Before | Now |
|---|---|---|
| service `settings.patch` | `validateSettings` (control type, range, options, row uniqueness, declared `checks`) | same + per-key `validate` rules (format, cross-field, rows against other rows) |
| group `settings.patch` | `validateGroupSettingRows`: key membership + duplicate scope only | key membership + duplicate scope + full value validation (group controls AND service registry) |
| dashboard service form | numbers sent as text when unparseable; row enum columns as text; new rows seeded with `''` | numeric field emits numbers only; enum columns use a select; rows seeded by column type |
| dashboard group form | numbers/durations sent as text when unparseable | numeric field emits numbers only |

## Findings and what changed

### Fixed

1. **Group values were not typed at all.** `validateGroupSettingRows` checked `isGroupSettableKey`
   and duplicate scopes. `runtime.replicas: "many"`, `domains.domain: {}` or a 30s timeout beside a
   30s interval were stored and inherited by every descendant service.
   `validateGroupSettingValues` now validates each value: group-schema controls (toggle, number,
   duration range, text format and length, static select/multiselect options, map key format and
   entry count) and, for service keys, the **same `validateSettings`** the service write uses.
   Capability refusals are neutralised for group defaults (a default is not refused for a runner it
   may not end up on), but types, ranges, declared checks and per-key rules still apply.

2. **Keys present in both schemas bypassed the service rules.** The group schema mirrors the health
   probe and placement strategy. The first implementation validated only the group copy, so
   "health path must start with `/`" and the timeout-vs-interval check were skipped for groups.
   Both schemas are now applied to a shared key.

3. **Row enum columns were free text.** `structured-editors.tsx` rendered `number`, `boolean` and
   everything else, so `kind` (volume/bind), `operator` (eq/ne) and `protocol` (tcp/udp) were open
   inputs; the server refused the text only after Save. `select` columns now render a select.

4. **A new row was invalid from birth.** "Add row" seeded every column with `''`, including number,
   boolean and select columns. It now seeds by column type: first option, `false`, or absent.

5. **Numbers were sent as strings.** Both forms did `Number.isFinite(parsed) ? parsed : raw`, so an
   unparseable value travelled as a string and the only feedback was a server `type` error. One
   `NumberField` (shared by both tabs) keeps the typed text local, emits a finite number or `null`,
   applies `type=number`, `min`, `max`, `step`, and shows the unit.

6. **Format and cross-field rules the configuration implies were missing.** Added per-key rules to
   the service registry (`SettingSpec.validate`), run on the proposed values:
   - health path: required unless a command probe is set; must start with `/`;
   - health host: host[:port] only, no scheme or path;
   - health port: must be the service port or a published container port (when one is declared);
   - intervals/timeouts must be positive; memory at least 1 MiB;
   - volumes: source present, container path absolute, bind source absolute, named-volume name valid;
   - published ports: every row has a container port; node ports are unique across rows;
   - placement constraints: swarm key shape, value required;
   - network mode `overlay` only on the swarm runner;
   - Dockerfile path and start command cannot be empty;
   - build-argument names must be variable names.

### Also fixed in this round

- **Environment-specific group rows no longer leak.** A group row with `env_kind` applied in every
  environment because the service layers read all group rows. Layers now include only unscoped rows
  plus the selected environment's, with the environment row winning inside one group; enforcement
  follows the same filter, so a production lock does not lock staging. The group's effective view
  uses the same rule (and accepts an environment, ready for the read to expose it).
- **Group conditions are enforced server-side.** `requires` and `hideWhen` whose terms are
  decidable from the patch itself (self scope) now refuse the write: `domains.dnsProvider` without
  `domains.domain` is rejected with the schema's own reason. Conditions that need lineage or
  providers stay unknown and do not block (listed below).
- **A second input path: the JSON lane.** Both settings tabs can switch to "Edit as JSON", which
  shows the same object the form builds. It is not an escape hatch: the payload goes through the
  same server validation. `null` unsets a key; an absent key is untouched. The group tab maps
  `null` to its `unset` list.

### Open (named, not silently accepted)

- **Group `requires` / `hideWhen` / `optionRules` are UI-only.** The server validates types and
  rules but does not yet refuse `domains.dnsProvider` when no domain is set, or an issuer whose
  provider is missing. These conditions read ancestors and provider facts the group write does not
  load yet.
- **Dynamic option sources** (`provider`, `regions`, `owners`, `roles`, `environments`) are not
  enumerable at write time from the schema alone: the schema says "options come from providers",
  and the form renders a text field for them. A group can store an id that does not exist; the
  service sees an unusable reference. Needs a provider-aware read before the write.
- **Group environment overlays:** the panel always patches with `envKind: null`, so a group cannot
  yet set a per-environment default even though the store keys on it.
- **`union` controls** are read-only in the form ("variant editor not in this slice"); the value is
  validated by the control but cannot be edited.

## Tests added

- `packages/capabilities/src/validate.spec.ts`: the per-key hook runs on proposed values, is
  skipped for absent values, and its problems are reported.
- `apps/api/tier/project/src/modules/group/group-settings-validation.spec.ts`: wrong service type,
  cross-field rule across two keys, group text format, and service per-key rules (health path,
  bind source, constraint key).
- Existing service settings and group suites: 37 tests pass.

## How to read a refusal

`validateSettings` is the single schema: control type/range/options → rows/uniqueness → declared
`checks` → per-key `validate`. The service write and the group write both call it, so a value the
group accepts is a value the service accepts.
