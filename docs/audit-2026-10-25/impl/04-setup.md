# 04 — Setup wizard recovery, shell & imports

## Done
- Retry re-fires the failed trigger with the retained payload instead of resetting — `packages/ui/src/components/setup/setup-wizard.tsx` — `retainedTrigger` state is set by `runTrigger`; `retryStep()` re-mutates it; `WizardState` shape unchanged.
- Explicit "Start over" added beside Retry in both progress alerts; footer "Start over" disabled while `setupState.state === 'provisioning'` with a title explanation — same file — `handleStartOver()` is the only reset path; 11-01/11-08.
- Success toast removed (no success claim before the ingress swap/verification) — same file — `toast.success` and `sonner` import gone; `markSetupComplete` guard retained.
- Wizard page now renders inside its own `<main>` shell — `apps/web/src/app/setup/page.tsx` — wizard mount wrapped in `<main min-h-screen>`.
- Single page-level `<h1>` — `packages/ui/src/components/setup/setup-wizard.tsx` — header title promoted from `span` to `h1`; step titles stay `h2` and remain the only other headings.
- Deleted the bare spinner fallback — `apps/web/src/app/setup/loading.tsx` — deleted.
- Rewired the app-local Button import to the package equivalent — `apps/web/src/app/setup/_component/ErrorScreen.tsx` — `@n0safe-labs/ui/components/shadcn/button`.
- Removed two pre-existing unused destructured API members so the touched file lints clean — same wizard file — `signInWithEmail`, `postSetupRedirectUrl`.

## Skipped
- 11-02 remote reload tiles — outside this task (needs the remote-progress context branch).
- 11-16 wizard copy (`Mesh node`, `v1.0.0`, SQLite footer) — outside this task.
- Moving `markSetupComplete()` behind verification/sign-in — task limited to removing the toast; progress-step still calls it on `completed`.

## Risks
- `retainedTrigger` holds the admin password in client memory, as `state.local` already did; it is never persisted.
- Retry is disabled when the run was adopted after a reload (no payload was fired this session); a stream-only failure in that path still offers Start over only.
- Lint: touched files exit 0; the wizard keeps its pre-existing `import/order` warnings (type imports grouped with `@deployer` values).
