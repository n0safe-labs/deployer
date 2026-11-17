# 19 — Account & node settings

## Done

- F2 — `components/account/change-password-card.tsx`, `settings/account/page.tsx` — real Password card beside Email address: `authClient.changePassword` with current/new/confirm, inline min-length and mismatch validation, server error inline, success state. No new endpoint.
- F18 (sessions) — `components/account/security-cards.tsx` — current session marked "This device" from `useSession().session.id`; its revoke is disabled with an explanation instead of signing the operator out mid-task. Other-session revoke already existed (`revokeSession`/`revokeOtherSessions`).
- F18 (API keys) — `security-cards.tsx` — one derived state per key (`expired` → `disabled` → `active`); the Expires column no longer repeats the expired badge. "revoked" is not a stored state here: `revokeApiKey` deletes the row.
- F15 — `settings/account/profile-form.tsx`, `components/account/change-email-card.tsx` — profile copy now points to the real control with an anchor; the change card prints `Current: <address>` above the input.
- F3 — `settings/maintenance/maintenance-view.tsx` — per-row State is computed from `retentionRows(...).enforced` (`Enforced`, or `Not enforced yet: <field>`); card copy/badge now say only `cleanupSchedule` is unread by the sweep. The sweep does enforce the other three (`apps/api/tier/runtime/.../deployment-retention.policy.ts`).
- F7 — `settings/node/_components/node-config-form.tsx` — database URL is `type="password"` with the same reveal toggle as the summary; `autoComplete="off"` kept. Read/summary mode was already masked.
- F6 (copy only) — `node-view.tsx`, `node-config-card.tsx`, `use-node-config-form.ts` — the next step is now explicit ("restart from the host: `docker restart <container>`") instead of implying a control exists.
- F2/F15 consequence friction — 2FA "Turn off" and API-key revoke now open an `AlertDialog` naming the consequence; account delete keeps its typed `delete my account` phrase.
- Lint: `bun lint --no-script --no-type-aware` on all touched files → no errors (one pre-existing `import/order` warning in `profile-form.tsx`).

## Skipped

- F6 "Pending restart" badge — needs a persisted-vs-running comparison the mesh state does not expose; a badge computed from absent data would be the same lie. Documented the host restart instead.
- F8 (2FA QR) and F9 step-up on 2FA disable — F8 needs a QR dependency/atom; F9's passkey re-auth is a larger flow. Only the consequence confirm landed.
- Hardcoded dead 2FA row (11-12) — lives in `apps/web/src/app/auth/me/page.tsx`, outside this slice's owned paths.
- `44-settings-account.md` — does not exist in `docs/audit-2026-10-25/`; used `10-settings.md` + `11-auth-onboarding.md`.
- F11/F16/F17 table overflow, layout and colour tokens — other slices.

## Risks

- `changePassword` is called through the typed Better Auth client; reviewers should confirm `revokeOtherSessions: false` matches the product expectation (other devices stay signed in by design).
- Current-session matching relies on `listSessions[i].id === useSession().session.id`; confirm both come from the same session store at runtime.
- Pre-existing type-aware lint debt in `profile-form.tsx` (`user.name ?? 'User'`, `currentSession?.user?.name ?? ''`) remains untouched; `bun lint --no-script` without `--no-type-aware` fails on those lines because the workspace type artefacts were unavailable during this task.
