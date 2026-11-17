# 21 — Forms system redesign

## Verdict

`apps/web` has no form layer; it has editable surfaces that each re-decide the
same nine things. Four engines coexist: `@tanstack/react-form` (12 files), the
local `useSimpleForm` (4 provider dialogs), per-field `useState` (settings and four
of the five service-configuration pages), and a complete RHF primitive in
`vendor/packages/ui/src/components/shadcn/form.tsx:1-40` with **zero callers**
while `apps/web/package.json:105` still declares `react-hook-form`.

The damage is behavioural:

- **Three validation surfaces.** Inline + `aria` (`auth/signin/page.tsx:359-410`),
  a toast on submit (`projects/_components/configuration/GeneralConfigCard.tsx:46-49`),
  a disabled button with no message (`settings/roles/_components/role-dialog.tsx:212`).
- **No dirty state, no guard.** The only `dirty` is
  `cluster/_components/swarm-config-panel.tsx:59`; no `beforeunload` or route
  blocker exists (F-02, 11-03); closing the create-service wizard resets it
  (`CreateServiceWizard.tsx:180-195`).
- **Save buttons are per-card.** `general-view.tsx:263-269,415-421,479-485`
  renders one handler three times; `environment-view.tsx:291-299,705-711` twice
  with different scopes but identical effect (F-05, F-06, S8-04, S8-05).
- **Labels and permissions are per-call-site.** 39/148 `<Label>` and 105/115
  `<FieldLabel>` lack `htmlFor` because `field.tsx:62-114` is a pass-through
  (F-04); none of the five config forms gates on `service:update`, so a viewer
  fills the form and gets a 403 (S8-06).

The answer is not "pick a form library": it is one contract, one field renderer
that owns ids and error wiring, and one sticky action bar — then delete the four
stacks that each got a different subset right.

## Target design

**Job:** every editable surface answers the same four questions the same way —
what changed, is it valid, where is the error, what happens if I leave.

### The contract

`apps/web/src/lib/forms/`, named as form infrastructure in
`apps/web/ARCHITECTURE.md:62`, is absent; it holds the whole contract.

| Concern | Rule |
|---|---|
| Values | `defaultValues` is `z.infer` of the form schema, never `{}` (`provider-view.tsx:86-89` caused S8-02) |
| Validation | One Zod schema per form, reused from the contract. Validate on change so `canSubmit` is honest; **display** only after blur or a submit attempt; errors render inline with `role="alert"`, `aria-describedby`, `aria-invalid`, never a toast |
| Dirty | `form.state.isDirty` against the last **committed** snapshot; `reset()` restores that snapshot and the bar shows the count |
| Submission | One handler, disabled while pending; the form never toasts (the mutation's `onSuccess` does, guardrail 2); failure keeps values and the dialog open (10 F14); server errors land in a top summary and focus the first invalid field; one `<FormSaveBar>` per page (per form where a page hosts independent forms) with reserved height |
| Navigation away | `useDirtyGuard(form)`: `beforeunload`, app link/tab interception, draft recovery. Next 16 has no `useBlocker`, so browser-back inside the SPA still escapes; the draft is the stated safety net |
| Permissions | `canEdit` false → fields disabled and `ReadOnlyFormBanner` names the missing capability; Save/Discard and any create/delete action are absent. Fields stay visible read-only rather than hidden |

`StandardDomainErrorPayload` is `{statusCode, code, message, orpcCode}` only
(`lib/orpc/typed-errors.ts:7-9,31-33`), so no endpoint can attribute an error to
a field. **API change:** optional `fields?: Record<string, string[]>`; until it
lands, render one summary error and do not guess a field.

### The one field primitive

`<FormField>` renders label → control → help → `[role=alert]` error, owns ids
and `aria` wiring; the control is a render prop, so nothing can be forgotten:

```tsx
<FormField name="baseDomain" label="Base domain" help="…" optional>
  {(f) => <Input {...f.input} />}
</FormField>
```

The presentation half lives in `vendor/.../shadcn/field.tsx` so the setup wizard
(in `packages/ui`, which cannot import `apps/web`) can use it; the TanStack
binding is `apps/web/src/lib/forms/form-field.tsx`. Presets: `TextField`,
`TextareaField`, `NumberField` (+ unit), `SelectField`, `SwitchField`,
`SecretField`, `RepeaterField` (env vars, mesh URLs). `SecretField` is the only
legal credential renderer: `type="password"` + explicit reveal (10 F7, S8-12).

### Merge / split / inline

- **Merge mechanism and surfaces.** The five config pages keep their routes
  (guardrail 6) and become five `useAppForm` pages with one bar each. Project
  create + edit is one `ProjectFormDialog`
  (`projects/_components/list/project-dialogs.tsx:31`); `GeneralConfigCard` edits
  the same three fields through a second mutation — delete its form and link to
  the real editor (guardrail 1).
- **Split.** `environment-view.tsx` becomes two forms — membership and variables —
  each with its own Save/Discard and dirty state (S8-05).
- **Inline.** DNS records, env-var rows and secret descriptions edit in place,
  one row per form instance, Esc reverts, Enter commits.

### Wireframe — service general (desktop)

```
┌ Service › api › Configuration · General ─────── [Deploy to production] ┐
│ You are a viewer. service:update is required to change these settings.  │
│ Identity   Name [ api ]   Description [ Public API ]                    │
│ Runtime    Replicas [3]  CPU [0.5]  Memory [512 MB]  (not enforced)     │
│ Retention  Keep last [5] successful deployments                         │
├─────────────────────────────────────────────────────────────────────────┤
│ ● 3 unsaved changes        [Discard]             [Save changes]         │
└─────────────────────────────────────────────────────────────────────────┘
mobile: one column, sections stack, bar full-width above the safe-area inset.
```

The PPR fallback paints the same header and 56px bar with a disabled Save (guardrail 5, slice 28).

### Page inventory

| Current | Target |
|---|---|
| `projects/[projectId]/configuration` (GeneralConfigCard form) | keep page; **delete form** → summary + "Edit project" link |
| `.../services/[serviceId]/configuration/general` | keep; 3 cards → 1 form, 1 bar |
| `.../configuration/environment` | keep; **split** membership / variables |
| `.../configuration/network` | keep; DNS records become inline row editors |
| `.../configuration/provider` | keep; failed schema fetch blocks Save (S8-02) |
| `.../configuration/environments/[environmentId]` | **delete**; 192 read-only lines duplicating the list row |
| `projects/[projectId]/environments` | keep; dialog → one form |
| `settings/{account,node,roles,users,secrets}` | keep; forms migrate; role change becomes a dialog (10 F12) |
| `/auth/*`, `/invite`, `/setup` | keep; forgot/reset/invite get a `<form>` and one `AuthForm` |
| `/auth/me` profile | **delete the form**; the owner is `settings/account` (11-12) |

## Destructive actions

In order. The RHF half of item 1 and the field forks can start immediately;
`use-simple-form.ts` dies last. Policy for destructive submits: never the Save
button — a separate Danger-zone action through slice 23's `ConfirmDestructive`,
typed name for project/service/environment/secret, plain confirm for cheaper
objects (F-09, 10 F4, 10 F9, 10 F12).

1. `vendor/.../shadcn/form.tsx`, `react-hook-form` (`apps/web/package.json:105`,
   `vendor/packages/ui/package.json:70,135`), the unused `@hookform/resolvers`
   (`apps/web/package.json:42`) and, after the provider dialogs migrate,
   `admin/providers/_lib/use-simple-form.ts`. Keep `form-errors.ts` and its test
   as the schema→message helper. F-03 leaves the stack open; this answers it —
   RHF buys nothing TanStack does not already do in 12 files.
2. Four field forks: `settings/node/_components/field.tsx`,
   `docker/.../form-primitives.tsx`, `docker/.../text-field.tsx`,
   `admin/providers/_components/text-field.tsx`. The providers `TextField:12-105`
   is the reference — promote it into `FormField`, delete all four;
   `secret-input.tsx` promotes to `SecretField`.
3. Duplicate Save buttons: `general-view.tsx:263-269,415-421,479-485`,
   `environment-view.tsx:291-299,705-711` (F-05, F-06, S8-04, S8-05).
4. `configuration/environments/[environmentId]/` (page, view, route.info) — no
   edit control, no unique fact, a worse copy of the environments row.
5. `GeneralConfigCard`'s form body; keep the card as a summary (guardrail 1). Needs the project editor reachable from the configuration page first.
6. `/auth/me` profile form and its hardcoded 2FA row (11-12).
7. `role-dialog.tsx:212`'s silent disabled submit and `users-view.tsx:119-130`'s
   commit-on-change role `Select` — shared form + confirm dialog (10 F12).

## New features & actions

| # | Capability | Value | Data/API | Effort | Depends on |
|---|---|---|---|---|---|
| 1 | `FormField` presets with generated ids | Removes 144 unassociated labels and the "edit text" SR defect | — | S | — |
| 2 | Sticky `FormSaveBar` (dirty count, Discard, Save) | One commit point; fixes the 2–4-Save pages | — | S | 1 |
| 3 | `useDirtyGuard` (`beforeunload` + links + tabs) | Stops losing work on reload/back/close (F-02) | — | M | 2 |
| 4 | Draft recovery in `sessionStorage`, secrets omitted, "Restored 14:32 · Discard" | A crash no longer wipes the wizard or the setup admin account (F-02, 11-03) | — | M | 3 |
| 5 | Submit-error summary + focus-first-invalid | Users learn how many fields need attention and land on the first | `fields?` | S | 1 |
| 6 | `.env` paste/import + bulk delete for variables | The repeater is the worst form in the app (`environment-view.tsx:585-683`) | — | M | 1 |
| 7 | One read-only mode driven by a single capability | Viewer sees a reason instead of a 403 after filling the form (S8-06) | — | S | 1 |

Skipped: autosave anywhere (node config included, until 10 F6's pending-restart state exists), a second wizard state machine, per-field analytics.

## Implementation plan

**P0 — delete (1 day).** RHF file, deps, three field forks; `rg hookform` empty;
`bun x turbo run type-check lint --filter=@deployer/web --filter=@n0safe-labs/ui`.

**P1 — primitives (3–4 days).** `apps/web/src/lib/forms/`: `use-app-form.ts`,
`form-field.tsx`, `fields.tsx`, `form-save-bar.tsx`, `use-dirty-guard.ts`,
`use-form-draft.ts`, `read-only-banner.tsx`, `focus-first-invalid.ts`; `FormField`
in `vendor/.../field.tsx`. Tests: visibility gated on touch, `reset()` restores
committed values, drafts omit `secret` fields, `aria-describedby` joins help+error.

**P2 — reference migration (2 days).** `configuration/general`: three cards → one
form, duplicate handlers removed, fallback with the bar.

**P3 — remaining service config (3–4 days).** Environment (split), network
(inline DNS), provider (schema error blocks Save; no raw JSON, S8-12), preview
(or delete with slice 41); gate all five on `service:update`.

**P4 — projects, environments, settings (5 days).** `ProjectFormDialog` onto the
contract; delete `GeneralConfigCard`'s form; environment dialog + list; node
(Zod + `SecretField`), account profile, roles (dialog + confirm), users (search is
slice 22; role change and remove go through the contract), secrets.

**P5 — auth & setup (2–3 days).** `AuthForm` on `FormField` for forgot/reset/
invite/device, `<form>` + `type="submit"` (11-06); setup gets draft recovery and
the Retry/Start-over split (11-01, 11-03), password confirmation and `aria`
wiring on the account step (11-11).

**P6 — providers, features 5–7, cleanup (3 days).** Four dialogs migrate; bulk
variable import, error summary, read-only banner. Delete `use-simple-form.ts` and
the provider `TextField` fork; move remaining raw `<Label>` pairs onto `FormField`
(F-04).

## Acceptance criteria

1. `rg -n "useSimpleForm|react-hook-form" apps/web/src vendor/packages/ui/src`
   returns nothing; no form declares its own `useState` value bundle.
2. Each of the five config pages has exactly one Save per form, disabled with no
   changes, with an accurate dirty count after edit → discard.
3. Every migrated field has an accessible name, `aria-invalid` only while an error
   is shown, and the error referenced by `aria-describedby`; 0 `<Label>` without
   `htmlFor` in the config pages.
4. Reloading a dirty page warns and restores the draft (minus secrets) with the
   timestamp banner; Esc on the create-service wizard warns.
5. A viewer sees a disabled form naming the capability and no Save; a failed
   submit keeps inputs and focuses the first invalid field.
6. Every migrated page's PPR fallback paints the real header and a 56px bar, so
   the form does not shift on hydration.

## Open questions

1. TanStack or the shipped RHF primitive? This picks TanStack: 12 files use it and
   it handles arrays/non-string values; the wrapper survives either answer.
2. Can the API add `fields?: Record<string, string[]>` to the standard error
   payload? Without it a server validation error stays a form-level summary.
3. Is `configuration/environments/[environmentId]` owned by slice 39 — delete it
   or give it an editor? One of the two.
4. `sessionStorage` (per tab, dies with the browser) or `localStorage` (survives a
   crash, leaks the DB hostname) for drafts? This keeps `sessionStorage` and
   excludes the password.
