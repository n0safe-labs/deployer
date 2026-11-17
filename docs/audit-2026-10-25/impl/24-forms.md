# 24 — Forms system primitives (F-03 / F-04)

## Done

- `FormField` — `apps/web/src/components/forms/form-field.tsx` — label always gets `htmlFor`; the control (`Input`, `Textarea`, `Select`, any single element) is cloned with a deterministic `id`, `required`, `aria-invalid` only while an error exists, and `aria-describedby` joining help + error ids. Renders label → control → help → `role="alert"` error and a `*` + sr-only required marker.
- `FormSaveBar` — `apps/web/src/components/forms/form-save-bar.tsx` — sticky footer with an `aria-live` dirty count ("1 unsaved change"/"N unsaved changes"), Discard, Save with `loading`/`aria-busy` pending state, and a visible `disabledReason` referenced by `aria-describedby`; Save/Discard disable with no changes or while pending.
- `useDirtyGuard` — `apps/web/src/components/forms/use-dirty-guard.ts` — shallow per-field snapshot comparison (nested values/arrays compared by JSON), `beforeunload` listener only while dirty, and `confirmNavigation(event?)` that calls `preventDefault()` on cancel (usable directly as an anchor `onClick`). No router imports.
- Barrel — `apps/web/src/components/forms/index.ts` — exports the three primitives and their prop types.
- Test — `apps/web/src/components/forms/__tests__/use-dirty-guard.test.ts` — 3 cases: equal/changed counts, listener only while dirty, confirm-navigation allow/cancel. `bunx vitest run src/components/forms`: 3 passed.
- Lint — `bun lint --no-script` on all five new files: no problems.

## Skipped

- Migrating existing forms and pages (the five config pages, provider dialogs, node config, auth) — out of scope for this task; primitives are new files only.
- `FormField` presets (`TextField`, `SelectField`, `SecretField`, `RepeaterField`) and draft recovery (`sessionStorage`) — later slices of proposal 21; not requested here.
- Server field errors (`fields?: Record<string, string[]>`) — needs an API/contract change.

## Risks

- `FormField` injects ids into a single child element; wrapping several controls (radio group) needs a group API later.
- Dirty counting is top-level per key: changing two keys in one nested object counts as one field; fix when a form edits nested objects.
- `beforeunload` relies on `preventDefault()` only (modern browsers); remove the dialog if an old-browser target appears.
- No `pnpm`-free type-check was run per wave rules; reviewer should confirm `cloneElement` prop inference under the app tsconfig.
