# 14 — Service configuration

## Done

- P0: provider/builder schema failures are now blocking. `useProviderSchema` /
  `useBuilderSchema` errors are read, rendered inline with Retry, Save is
  disabled, and `saveConfig` refuses to run; a missing schema omits
  `providerConfig` / `builderConfig` instead of writing `null` — `configuration/provider/provider-view.tsx`.
- Clearing "Max successful deployments" no longer writes 5: the field seeds
  blank and saves `undefined` (key omitted by the optional contract) —
  `configuration/general/general-view.tsx`.
- One Save action per page (sticky bar on General, Variables, Network; existing
  single header action on Source & build and Previews). General's three
  identical card Saves and Variables' two Saves are gone; existing state and
  handlers retained. Variables' Cancel now discards membership **and** variable
  rows — `general-view.tsx`, `environment-view.tsx`, `network-view.tsx`.
- `ENV_META` colour map deleted; environment cards use the shared
  `EnvironmentBadge` (dot + text label) — `configuration/environment/environment-view.tsx`.
- Writes gated on `useProjectCan(projectId, 'service:update')`: disabled
  `fieldset` over each form, disabled/stated Save (`title` + bar sentence),
  `ProjectViewerNote` when read-only — all five configuration views.
- Five disabled "Not supported" edge-toggle rows collapsed to one sentence —
  `configuration/network/network-view.tsx`.

## Skipped

- Preview route/view deletion — route cut deferred by wave-1 rules; view only
  gated read-only.
- Retention `null` — the contract field is optional (`z.number().optional()`),
  not nullable; omit is the contract-safe equivalent, so no API edit was made.
- Port move from General to Network, environment override matrix, `.env`
  dry-run, diff drawer, config history — later proposal items, not this task.

## Risks

- Verify a forced provider/builder schema 500 keeps the stored config: Save is
  disabled and `saveConfig` returns early, but the omission path is worth an
  end-to-end check.
- `fieldset disabled` relies on native form-control semantics; Radix triggers
  are buttons, but confirm the DNS card's provision controls (inside Network's
  fieldset) disable as expected for viewers.
- Retention: omitting `maxSuccessfulDeployments` preserves the old value when
  the operator cleared it. That matches "never write an unchosen value"; if the
  product wants clearing to unset it, the contract needs a nullable field.
