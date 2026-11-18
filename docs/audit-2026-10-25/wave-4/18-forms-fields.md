# 18 — Every form and field

## 1. Scope & method

Enumerated every construct in `apps/web/src` that accepts operator input, plus the
shared setup wizard in `packages/ui/src/components/setup`. Census from the tree:

| Thing | Count | How |
|---|---|---|
| `<form>` elements | 128 in 29 files | `grep -rn '<form'` |
| `<Input>` | 167 | `grep -rn '<Input'` |
| `<SelectTrigger>` / `<Switch>` / `<Checkbox>` / `<Textarea>` | 69 / 33 / 8 / 6 | same |
| Placeholders | 232 | `placeholder=` |
| Total controls | 283 | sum above |
| `htmlFor` | 129 | |
| `aria-invalid` | 33 | |
| `aria-describedby` | 16 (8 outside primitives) | |
| `role="alert"` | 41 | |
| `*` required markers | 7 | |
| `sr-only` "(required)" | 1 | `form-field.tsx:82` |
| `FormField` call sites | 40 in 2 real files | general 14, network 5, plus provider/environment 0 |
| `FormSaveBar` call sites | 4 | the four service config views |
| `useDirtyGuard` call sites | 4 | same four |
| `confirmNavigation` call sites | **0** | only the hook and its test |
| Autosave paths | **0** | no `onChange`→mutation, no debounce |

The measurement that matters: **three field dialects** — `FormField`
(`components/forms/form-field.tsx`), `TextField` (`admin/providers/_components/text-field.tsx`)
and raw `Label`+`Input` — over 283 controls; only the first two own `aria` wiring.

## 2. Current state, element by element

Legend: **V** = validation timing (submit / blur / change), **A** = error association.

| Form (file) | Fields | V | A | Save | Verdict |
|---|---|---|---|---|---|
| Sign in `auth/signin/page.tsx` | email, password, 2FA code | blur, form-level schema | email/password: `aria-invalid`+`aria-describedby` (`:344`,`:404`); 2FA code none (`:263`) | submit button, disabled while verifying | keep; fix 2FA |
| Forgot / reset password `auth/forgot-password/page.tsx`, `auth/reset-password/page.tsx` | email; new password | none client-side; length | none; `aria-invalid` `:111` without `aria-describedby` | button disabled while empty (`:100`) | keep |
| Accept invite `invite/_components/invite-view.tsx` | name, password | none until submit | `aria-invalid` `:233`, hint text has no id | button disabled on length (`:241`) | rewrite: no `<form>` |
| Setup — local account `setup/steps/local-account-step.tsx` | username, email, password | blur, inline | label `htmlFor` yes (`:96`); errors `:120` have **no** `aria-invalid`/`aria-describedby` | submit, `canSubmit` | keep shape, wire aria |
| Setup — database `steps/local-database-step.tsx` | db URL, dashboard shape | probe on type | none; `ConnectionStatus` is a sibling (`:293`) | Continue disabled while probing | keep |
| Setup — mode/mesh/join `steps/mode-step`,`mesh-step.tsx:218` | radio cards, invite token | none | label present, no error slot | button disabled on empty | keep |
| Create project `projects/_components/list/project-dialogs.tsx` | name, description | blur (`:92`), then live | `aria-invalid`+`aria-describedby`+`role=alert` (`:88-105`) | submit; enabled while invalid | keep; no `required` marker |
| Wizard 1 — details `steps/StepBasicInfo.tsx` | name, description, tags | blur (`:84`) | `aria-invalid` only; `FieldError` has no `id` (`:101`) → not announced | Next disabled by step gate | rewrite field |
| Wizard 2 — provider `StepProvider.tsx` | app, repo, branch, path, build args | step gate | `aria-invalid` `:234`; 3 `*` markers `:509,707,819`; no `htmlFor` anywhere | Next disabled | rewrite: combobox unlabelled (`searchable-select.tsx:91` has `role=combobox`, no name) |
| Wizard 3 — builder `StepBuilder.tsx` | root path, dockerfile, target, args, cache | step gate | no `htmlFor`, no aria | Next disabled | rewrite field |
| Wizard 4/5 — runner `StepRunner`+`runner/*` | 1–19 per runner (mock 19, orchestrator 13) | step gate | `RequiredInput.tsx:36` sets `aria-invalid`, no `aria-describedby` | Next disabled | rewrite field |
| Wizard 6 — runtime `StepRuntime.tsx` | tags, resources, replicas, health | step gate | none | Next disabled | rewrite |
| Wizard 7 — network `StepNetwork.tsx` | port, visibility, TLS, 7 health fields | step gate (`step-validation.ts:70`) | none; errors only as one summary `<ul role=alert>` (`CreateServiceWizard.tsx:293`) | Next disabled | rewrite |
| Wizard 8/9 — domains, advanced `StepDomains`,`StepAdvanced.tsx:62` | domain rows; env key/value pairs | none (optional) | env rows are **placeholder-only** (`DATABASE_URL`, `postgres://…`) | Next | rewrite |
| Wizard 10 — review `StepReview.tsx` | none | — | — | "Create and deploy" submit | keep |
| Config — General `configuration/general/general-view.tsx` | 14 controls | change (`:125`), shown after first Save (`:228`) | `FormField` owns ids (`:298+)`; Name is required but has no `required` prop | `FormSaveBar` (`:592`) | keep; add `required` |
| Config — Provider `configuration/provider/provider-view.tsx` | 2 selects + schema-driven fields | server | `DynamicField` labels `htmlFor` yes (`:37`), `*` appended to text (`:30`), no aria | `FormSaveBar` (`:527`) | keep |
| Config — Runtime `configuration/environment/environment-view.tsx` | N env rows | change (`:254`) | key: `aria-invalid`+`aria-describedby`+`role=alert` (`:638-660`); value: none | `FormSaveBar` (`:792`), disabled while dup keys | keep; value field unlabelled |
| Config — Network `configuration/network/network-view.tsx` | 5 `FormField` + record defaults | change | `FormField`; raw `Label` for record type (`:664`) | `FormSaveBar` (`:765`) | keep |
| Project settings `configuration/ConfigSectionCard.tsx` | 4 cards, edit-in-place | none | none | per-card Cancel/Save (`:118-136`), always enabled when editing | rewrite: no dirty count, no guard |
| Create environment `environments/EnvironmentFormDialog.tsx` | name, kind, description | submit | labels `htmlFor`; no error slot | button disabled while pending only | rewrite: no `<form>`, invalid name silent |
| Add domain `domains/AddDomainDialog.tsx` | domain, primary, subdomains | submit | `htmlFor`; no error slot | dialog button | keep |
| Bind domain `service-domains/AddDomainEntryForm.tsx` | domain, subdomain, path, ssl | submit + async conflict check (`:95-118`) | toast only | Add disabled until domain | keep: best duplicate handling in the tree |
| Provision record `service-network/ProvisionRecordDialog.tsx` | name, type, TTL, content, proxy | submit | toast only (`:67`); `Label` for name has no `htmlFor` (`:104`) | dialog button | rewrite |
| Cloudflare record `dns/cloudflare/[providerId]/_components/record-dialog.tsx` | type, name, content, TTL, proxied | submit (`:87`) | `aria-invalid` + `role=alert`; no `aria-describedby` | dialog button | keep, wire describedby |
| Invite user `settings/users/_components/invite-user-dialog.tsx` | email, role, project access | submit | label yes; no error slot | disabled on empty email (`:298`) | rewrite: no `<form>` |
| Create role `settings/roles/_components/role-dialog.tsx` | name, label, rank, description, permissions | live `valid` (`:176`) | `htmlFor`; no aria, no error slot | disabled until `valid` | keep; rank is `type=number min=-1` |
| Profile / change email `settings/account/profile-form.tsx`, `components/account/change-email-card.tsx` | display name, email | empty check in `onSubmit` (`:80`) | none; toast only | Save appears only while editing (`:238`) | rewrite field |
| Change password `components/account/change-password-card.tsx` | current, new, confirm | change | `aria-invalid`+`aria-describedby`+`role=alert` both (`:121-172`) | submit disabled until valid | keep: reference implementation |
| API key `components/account/security-cards.tsx:647` | name | none | none; toast on empty (`:550`) | button; Enter handled manually (`:656`) | rewrite |
| Ban user `settings/users/_components/user-dialogs.tsx` | reason, days | change (`:46`) | `aria-invalid`; error `p` has no id (`:92`) | disabled when invalid | keep, wire describedby |
| Notification channel `operations/delivery/_components/channel-dialog.tsx` | name, kind, url, secret, users, enabled | live `canSubmit` (`:81`) | `htmlFor`; no error slot | `<form>` + external submit (`:245`) | keep: the only dialog with a real form |
| Webhook rule `webhooks/_components/rule-dialog.tsx` | name, event, action, branch, paths, priority | name only | none | disabled on empty name | rewrite; priority has no `min`/`step` (`:240`) |
| Node config `settings/node/_components/node-config-form.tsx` | 11 fields | **none** | none; toast on server error (`use-node-config-form.ts:86`) | Save always enabled | rewrite |
| Node capacity `nodes/[nodeId]/_components/node-capacity-tab.tsx` | vCPU, memory (MB) | change (`:148`) | `role=alert` summary, inputs have no ids | Save | keep |

## 3. Target specification

### 3.1 `FormField` contract (settled by wave-3 `07-forms-config.md`; this is the detail it lacked)

`FormField` is the only field unit allowed. Its contract, as implemented in
`components/forms/form-field.tsx`, is correct and should be mandatory:

1. **Identity.** `id` = explicit prop → control's own `id` → `useId()`. The label is
   a real `<Label htmlFor>`; the control never needs its own id at the call site.
2. **Required.** `required` sets the control's `required` attribute and renders
   `*` **plus** `sr-only "(required)"` (`:77-87`). A marker that is `*` alone is a
   review reject; 7 such sites exist today.
3. **Help.** `help` renders `FieldDescription` with `${id}-help` and appends it to
   `aria-describedby` (`:52-61`). Help is not optional-by-omission: a field whose
   meaning needs a sentence must pass it, not a placeholder.
4. **Error.** `error` renders `FieldError` with `${id}-error` (which carries
   `role="alert"`, `vendor/packages/ui/src/components/shadcn/field.tsx:213`),
   sets `aria-invalid`, and appends it to `aria-describedby`. **A field is not
   allowed its own error `<p>`.** Error text is a sentence that names the fix, and
   the server's message is passed through unchanged when it exists.
5. **Timing.** Validate on change; display after blur or first submit — never
   before either. The same rule the four config views already implement
   (`general-view.tsx:227`, `attempted`).
6. **Read-only and forbidden shapes.** Disabled comes from the enclosing `fieldset`,
   not per input (`provider-view.tsx:348`); a `Switch` wrapped in a `FormField`
   keeps its label; a `Popover` trigger must forward `id`.

Every dialect collapses into this: `TextField` becomes `FormField` (it already
implements the same 1–6, so it is the migration source), raw `Label`+`Input`
becomes `FormField`, and `RequiredInput`/`RequiredError` are deleted.

### 3.2 Save-bar rules

`FormSaveBar` (`components/forms/form-save-bar.tsx`) is one bar per form, and the
rules are mechanical:

1. **One bar, sticky, `aria-label`.** It is the last element of the form, fixed
   above the safe-area inset on phones (`:31-38`). It is never per-card.
2. **The count is the truth.** `dirtyCount` comes from `useDirtyGuard(initial,
   current)` and is announced politely (`:44`). `0` renders "No unsaved changes";
   the Save button is disabled at `0` (`:60-68`).
3. **Save sends touched keys only** and the response is the new baseline (wave-3
   `07` §1). The bar does not own that logic; the form does.
4. **`disabledReason` is shown, never silent.** Missing `service:update`, a failed
   schema load, or unresolved duplicate keys render a visible sentence wired to
   Save via `aria-describedby` (`:51-67`). A disabled Save with no reason is a
   reject.
5. **Discard is real.** It restores the baseline and clears pending, and is also
   disabled when clean. It is not "Cancel".
6. **`DirtyGuard` is wired at the call site.** `confirmNavigation`
   (`use-dirty-guard.ts:80`) has **zero** call sites. The bar must receive
   `onNavigate` and the nearest router link must consult it, or `beforeunload`
   (`:63-75`) is the only protection and in-app navigation still discards.
7. **State model.** Clean → "No unsaved changes"; dirty → `N unsaved changes`;
   pending → `Saving…`, Save and Discard disabled. No third state.

### 3.3 Which forms get which

`<form>` submit belongs only to: auth, invite acceptance, setup, project create,
wizard steps, environment, role, ban, invite user/member, node config. Dialogs
without a `<form>` gain one so Enter submits a *valid* form and nothing else.
Destructive confirms use the existing `ConfirmDestructive` (3 call sites);
`project-dialogs.tsx:170` still hand-rolls its typed-name input.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | 240 of 283 controls have no programmatic label | `htmlFor` 129 vs 283 controls; wizard steps 0 `htmlFor` | Screen reader reads "edit text, blank" for most of the create-service flow |
| D2 | Wizard labels are decorative | `StepBasicInfo.tsx:73`, `StepRuntime`, `StepNetwork:207` (`FieldLabel` with no `htmlFor`) | Clicking the label does not focus; label is not announced |
| D3 | Comboboxes have no accessible name | `searchable-select.tsx:91`, `autocomplete-field.tsx:83`; used at `StepProvider.tsx:509,707` | The two most consequential wizard pickers are unlabelled |
| D4 | Errors are not announced | `FieldError` without `id` (`StepBasicInfo.tsx:101`), `RequiredInput.tsx:36`, `invite-view.tsx:233` | Error appears; nothing tells the operator or the screen reader which field is wrong |
| D5 | Placeholder used as label | `StepAdvanced.tsx:62,75` (env key/value), `environment-view.tsx:621,682` (aria-label only), `security-cards.tsx:1161` (password) | Once typed, the only cue to the field's meaning is gone |
| D6 | Required marked `*` only, or not at all | 7 `*` sites, 1 `sr-only "(required)"`; `general-view.tsx:298` name required but unmarked | Asterisk is unexplained to a screen reader and absent on most required fields |
| D7 | Enter submits an unrelated action | `CreateServiceWizard.tsx:245-252`: Enter in any field advances the step; on the last step Enter runs `handleConfirm` with `deployAfterCreate.current === true` | Typing a name and pressing Enter can **deploy** a service that was never reviewed |
| D8 | Enter submits nothing | No `<form>` in `invite-user-dialog.tsx`, `EnvironmentFormDialog.tsx`, `role-dialog.tsx`, `user-dialogs.tsx`, `AddDomainDialog.tsx`, `ProvisionRecordDialog.tsx` | Keyboard users must tab to the button; muscle memory fails silently |
| D9 | No inline validation at all | `node-config-form.tsx` (11 fields), `ConfigSectionCard.tsx`, `rule-dialog.tsx` priority, `ProvisionRecordDialog.tsx:67` | Server rejects; operator sees one toast and loses the field that caused it |
| D10 | Validation shown only at submit | `AddDomainDialog.tsx`, `invite-view.tsx`, `EnvironmentFormDialog.tsx`, `record-dialog.tsx:195` (`submitted`) | You learn a domain is malformed after the round trip, not while typing |
| D11 | Dirty guard is dead code | `confirmNavigation` 0 call sites; `confirmNavigation` only referenced in `use-dirty-guard.test.ts` | Leaving a half-edited config section by link or Back discards it; wave-3 §1 defect survives |
| D12 | Wizard close discards without prompt | `CreateServiceWizard.tsx:180-183` calls `handleReset()` unconditionally | 10 steps of input vanish on Esc or backdrop click |
| D13 | No autosave, no draft | no `onChange`→mutation anywhere; only `apps/setup` has `readSetupDraft` | Crash or reload loses the wizard (wave-3 feature #8 unbuilt) |
| D14 | Numeric fields accept impossible values | `role-dialog.tsx:232` `min=-1`; `SubServiceTabs.tsx:535` CPU `step=0.1` no `min`; `rule-dialog.tsx:240` priority no `min`; `ProvisionRecordDialog.tsx:139` TTL `type=number` no guard (NaN → `Number('')`) | Negative CPU/port/priority reaches the API; the fix is a server 400, not a field error |
| D15 | Invalid JSON silently ignored | `DynamicField.tsx:108-113` catches `JSON.parse` and keeps the last valid value | Provider config field refuses keystrokes with no message; operator assumes the field is broken |
| D16 | `revealAll` survives in the variables editor | `environment-view.tsx:248,349,579`; `env-editor-toolbar.tsx:97-102` | One click exposes every secret on screen, contradicting wave-3 "per-field reveal only" |
| D17 | Auth fields missing autocomplete / hint wiring | 2FA code has `one-time-code`; `invite-view.tsx:233` password has no `aria-describedby`; `profile-form.tsx:193` name has no `autocomplete="name"` | Password managers cannot group the invite password with its hint |
| D18 | Duplicate accepted silently (only some surfaces) | variables: rejected (`environment-view.tsx:269`); domain entry: async conflict check (`AddDomainEntryForm.tsx:95`); project/service names: no check until server | Two services can be created with the same name with no warning at all |
| D19 | Port field never moved | `general-view.tsx:333` still owns "Container port"; `network-view.tsx` has none | Wave-3 §2 "port lives in Network" is unbuilt; the config page still duplicates an identity/network fact |
| D20 | Save enabled with zero changes | `ConfigSectionCard.tsx:128` (Save active as soon as Edit clicked, even if nothing typed) | "Saved" toast for a no-op; the operator cannot tell a write happened |

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | `FormField` enforced by lint rule (ban raw `Label`+`Input`/`<Input` outside the primitive) | every form | — | S |
| 2 | Dirty guard posture: one route-level prompt for any dirty form, one confirm sentence, `beforeunload` fallback | shell + `useDirtyGuard` | route list of dirty forms | M |
| 3 | Wizard draft in `sessionStorage` (secrets omitted), Resume/Discard on reopen | create-service | `CreateService.values` snapshot | S |
| 4 | Field-level server error mapping: parse the diagnostics payload into `FormField.error`, focus the first invalid field | config + dialogs | API `fields` map (wave-3 noted it is absent) | M |
| 5 | Duplicate-name pre-check for project and service names, inline under the field | create project/service | a `nameTaken` read | S |
| 6 | One required-marker helper (`required` prop only), and a form-level "N fields need attention" summary that links each one | all forms | — | S |

Skipped: a form library migration. TanStack Form is already present and used by
6 forms; the gap is the field primitive, not the state library.

## 6. Acceptance criteria + cross-slice notes

1. Every control in the tree has a programmatic label (`<Label htmlFor>` or
   `aria-label`) and a stable `id`; count of unlabelled controls is **0**.
2. Every field error is reachable from its control via `aria-describedby`, carries
   `aria-invalid`, and is announced once (`role="alert"`), verified with a screen
   reader on create-service and config General.
3. `*` never appears without the `required` attribute and the `sr-only`
   "(required)" text; required fields with no marker (General name) are fixed.
4. Enter submits exactly one action per form; in the wizard, Enter advances a
   step and **never** deploys.
5. Leaving any dirty form by link, Back or reload prompts exactly once;
   `confirmNavigation` has ≥4 call sites.
6. Every numeric input declares `min`/`step`, and a negative or `NaN` value
   produces a visible field error before any request.
7. `FormSaveBar` is the only save affordance on the four config sections; clean
   forms have Save disabled with reason `undefined`, dirty forms state the count.
8. `revealAll` is gone; reveal is per field and auto-hides.

Cross-slice: slice 09 owns the four config sections' field-by-field target; slice
17 owns dialog cancel/focus/size; slice 19 owns the destructive confirms; slice 20
owns success/error feedback; slice 27 owns the error payload shape this slice
depends on for field-level server errors; slice 34 owns secret reveal. This slice
only fixes the field unit and the save bar, and does not re-open wave-3 `07`
decisions — it records which of them are still unbuilt (`D11`, `D13`, `D16`, `D19`).
