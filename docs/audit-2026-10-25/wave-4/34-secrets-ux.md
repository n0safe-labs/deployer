# 34 — Secrets, tokens and credential UX

Lens: every surface that holds, shows, copies, rotates or revokes a credential.
Settled: `wave-3/28-settings.md` (Secrets page, three account routes),
`wave-3/31-auth.md` (token readers, `useLinkToken`, `/auth/challenge`),
`wave-3/16-dns-providers.md` (`ProviderCredentialHeader`, `ReplaceTokenDialog`,
"rotating a rejected token leaves the old one working"). This slice does not
re-propose those; it counts what exists and names what is still wrong at the
control level.

## 1. Scope & method

Counted in the `apps/web` tree (client surface) and the API paths that feed it.

| Count | Value | How |
|---|---|---|
| Credential-bearing routes | 16 | see §2 |
| Credential-bearing dialogs/sheets | 9 | invite, set-password, rotate/retire, cloudflare add, cloudflare configure, github pat, github manual, gitlab form, delivery channel |
| `type="password"` occurrences | 10 in 7 files | `grep -rn 'type="password"'` (one is a comment) |
| Masked-field component | 1 (`SecretInput`) | `admin/providers/_components/secret-input.tsx` |
| `SecretInput` consumers | 1 (`TextField`) | `admin/providers/_components/text-field.tsx:60` |
| Clipboard writes | 12 | `navigator.clipboard.writeText` |
| Credentials arriving in a URL | 5 params on 4 routes + setup | `token` ×3, `user_code`, `claim` |
| URL values stripped after read | 1 of 5 | `domains/setup/claim.ts:35-55` |
| Credentials with a rotation path | 4 of 24 | platform secret, password, API key (re-mint), join token |
| Credentials with a revoke path | 6 of 24 | session, API key, join token, disconnect provider, retire generation, disable 2FA |

Method: opened every file named below, one row per credential, no code changes.

## 2. Current state, element by element

| # | Credential | Create | Reveal | Rotate | Revoke | Leak risk | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | Service env var value | config editor, free text | eye toggle, **client-side only**; "reveal all" is one click | edit + save (no history) | delete the key | API returns values in clear on read (`environment-view.tsx:548-556`); values live in React state, devtools, and any log the container prints | rewrite |
| 2 | `authSecretRef` / `secretRefs[]` | service wizard only | plain string in a table | **no UI** | no UI | reference is never resolved server-side (`secret-reference-picker.tsx:44-52`) | rewrite (wave-3 F18 owns the store) |
| 3 | Platform fleet secret | auto on node boot | never — fingerprint only | Rotate, capability + passkey step-up, old generation stays accepted | Retire generation, blocked until no rows hold it | fingerprints and generations only; correct by construction | keep |
| 4 | Account password | reset link or admin temp password | never | change, but `revokeOtherSessions: false` hardcoded (`change-password-card.tsx:57-61`) | n/a | old sessions survive a credential rotation | rewrite |
| 5 | TOTP secret + backup codes | enrol: password → `otpauth://` → confirm | URI printed in a `<code>` block, backup codes in a `<pre>` (`security-cards.tsx:1192`, `:1215-1245`) | re-enrol; "New backup codes" | Turn off 2FA: **one confirmed click, no factor** (`:1108-1130`) | URI is shoulder-surfable and screenshot-able; no QR by design; turning the factor off needs no proof | rewrite |
| 6 | Passkeys | browser ceremony | never | add new | delete per key | none found | keep |
| 7 | Session cookie / parked impersonation token | sign-in / impersonation start | never | `updateAge` 24h | revoke device, sign out everywhere | httpOnly, `sameSite: 'lax'`, 30-day absolute (`auth.ts:352-367`) | keep |
| 8 | API key (account) | name → key shown once + Copy (`security-cards.tsx:617-640`) | once, never again | delete + re-mint | delete row (final) | **no scopes** — key resolves to a full session (`plugins/index.ts:86-97`), expiry hardcoded 90 days (`security-cards.tsx:559`) | rewrite |
| 9 | Devtools API key | mint in devtools panel, 12 h TTL | panel only | re-mint | delete | cached in `sessionStorage` (`use-devtools-api-key.ts:29`) — readable by any script on the origin | keep (dev-only, gated) |
| 10 | Device user code | CLI polls, user pastes | no — not a secret, but no expiry is shown | n/a | deny | sits in `?user_code=` (`device-view.tsx:88-93`); approval page never states how long the code lives | rewrite |
| 11 | Invite token | created on invite, link copied | **re-readable forever** from `invite.list` (`pending-invitations-card.tsx:97-100`) | re-send mints another, old one stays valid | **not exposed** (`:210-214`) | in `?token=` (`invite-user-dialog.tsx:121-123`), read in a client initializer (`invite-view.tsx:41-57`), never stripped; `invite.list` returns the raw token to every reader | rewrite |
| 12 | Reset token | forgot-password request | once, in the mail | request again | single-use on submit | in `?token=`, read once, never stripped (`reset-password/page.tsx:25-38`) | rewrite (strip only) |
| 13 | Verify token | signup/email change | once, in the mail | re-send | single-use | same pattern (`verify/page.tsx:22-42`) | rewrite (strip only) |
| 14 | Setup claim token | installer prints `?claim=` | installers only | new install | n/a | URL value moved to `sessionStorage` and deleted from the address bar (`claim.ts:35-55`) | keep — the model |
| 15 | Node join token | Issue → shown once, 15 min, single use | once, in the dialog, with live countdown (`add-node-dialog.tsx:100-104,144,268`) | issue new | Revoke by id from the list (`join-tokens-list.tsx:135-152`) | values never listed again (`:33-37,110-113`); QR deliberately not rendered | keep — the model |
| 16 | Admin temporary password | generated client-side (`user-dialogs.tsx:213-215`) | **plaintext `Input`, no mask** (`:230-245`), Copy | re-set | replaces old password, ends sessions | shown in clear, copyable, no forced-change flag; gone once the dialog closes | rewrite |
| 17 | Cloudflare API token | paste, verified before write | write-only | **no UI**, although `useReplaceDNSProviderToken` exists and is unused (`domains/dns-providers/hooks.ts:57-61`) | delete account | masked input (`secret-input.tsx`); token never rendered | fix (wire the hook) |
| 18 | GitLab access token | paste, verified | write-only | **no UI** — delete and reconnect (`gitlab-view.tsx:200-210`) | delete account | `glpat-` in an encrypted column; reconnect changes the row id | fix (update contract) |
| 19 | GitHub App client + webhook secret | paste both, `SecretInput` | masked, reveal available | overwrite | remove app | reveal is unauthenticated; no last-verified stamp | keep |
| 20 | GitHub PAT | paste, validated, **not stored** | n/a | n/a | n/a | none — nothing persists (`github-pat-dialog.tsx:48-52`) | keep |
| 21 | Project webhook signing secret | paste "New secret" | write-only, `set`/`not set` only (`webhooks-view.tsx:239-262`) | overwrite | clear | no timestamp, no rotation overlap; secret is project-wide | keep, add facts |
| 22 | Notification channel target + signing secret | paste URL / secret | target masked to origin + last 4 (`channels-service.ts:64-73`) | overwrite, old kept if blank | delete channel | correct shape: write-only, server-side mask | keep — the model |
| 23 | Node database URL | config file / form | eye toggle (`node-config-form.tsx:176-205`) | edit + save | n/a | **plaintext in the node config file**; the API sends the full URL to the browser for the form | rewrite |
| 24 | Container env values | from the image | never — server replaces the value when the key matches password/secret/token/key (`container-inspect-detail.ts:163-169`) | n/a | n/a | `_PWD`, `CREDENTIALS`, `DSN`, `AUTH` are not matched and render in clear | fix (key allowlist) |
| — | Registry credentials | **absent** — "cannot store registry credentials yet" (`integration-list.tsx:222-226`) | — | — | — | — | absent, named |

Cross-cutting facts:

- One masked-field implementation exists (`SecretInput`) and exactly one consumer
  wraps it; the other eight secret inputs are hand-rolled `type="password"`, so
  reveal/press state and `aria-pressed` are re-invented per surface.
- Copy exists for the values a human must carry (API key, invite link, join
  token, backup codes) and **not** for one that must be compared or moved (env
  var value, node DB URL) — the two places an operator copies by hand today.
- Redaction happens in three unrelated places: server-side by key for container
  env, server-side by substring for build logs, client-side by key for audit
  detail. Nothing covers container or engine logs.

## 3. Target specification — the secret UX contract

Six rules, one primitive each. A surface that breaks one is rejected in review.

1. **Show once.** A value the API cannot return again is displayed in a
   `CopyOnceDialog`: masked by default, `Reveal` requires the same step-up as
   rotation, `Copy` is the primary action, and the dialog states what stops
   working when it is closed. Applies to: API key, invite link, temp password,
   join token, recovery codes, TOTP URI.
2. **Copy is an action, not a selection.** Every one-shot value gets a Copy
   button that reports success or failure (`Clipboard API` rejection is a real
   case on http origins). A selectable `<code>` block is not a copy action.
3. **Rotation with overlap.** Every credential that a running system uses has
   `Rotate`: the new value is verified before it is stored, the old one stays
   accepted for a stated window, and the UI names which nodes/consumers still
   use the old one. Two credentials already do this (platform secret
   generations; `replaceToken` verifies then swaps) — the pattern is the
   contract.
4. **Never in a URL.** A token may arrive in the query (a CLI prints it, a mail
   carries it) and is removed on first read with `history.replaceState`, exactly
   as `claim.ts` does. A token that stays in the address bar is a token in
   history, in a screenshot and in the `Referer` of the next navigation.
5. **Masked in lists.** Any list that enumerates credentials shows an identity,
   never a value: fingerprint, generation, `dk_…` prefix, origin + last four,
   `token.id.slice(0,8)`. Hiding is done by the server, not by CSS.
6. **Reveal needs re-auth or capability.** Revealing a stored value requires a
   passkey step-up (`stepUpContract`, already used by the secrets module) or a
   capability the account may not hold (`platform.secret:read`). A password
   prompt is not a step-up; a confirm dialog is not a step-up.

Resulting anatomy of `/settings/secrets` (wave-3 28 keeps the route): the page
stays as it is — it already satisfies 1, 3, 5 and 6 — and it gains the
`SecretReveal`/step-up primitive as the destination the rotate dialog links to,
so the operator does not lose the dialog to go and verify.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| D1 | Invite token is in a URL **and** read in a client initializer | `invite-user-dialog.tsx:121-123`, `invite-view.tsx:41-44,57` | the link is in browser history, in any screenshot, and in the referrer of every asset the page loads; a shoulder-surfed address bar is a working account |
| D2 | Every pending invite's raw token is returned by `invite.list` and rendered with a Copy button | `invite.ts:320-326`, `pending-invitations-card.tsx:32-34,97-100` | "shown once" is false for invitations: any account that can list invites can mint a live acceptance link at any time, with no step-up and no audit row |
| D3 | Invitations cannot be revoked | `pending-invitations-card.tsx:210-214` | a link sent to the wrong address stays valid for 7 days; the only remedy is waiting |
| D4 | Cloudflare token has no rotation UI although the mutation and hook exist | `cloudflare-account-card.tsx:126-155` (Test / DNS records / Remove only), `dns-providers/hooks.ts:57-61` | a token near expiry or a leaked one forces delete-and-reconnect, which drops the edge binding the account runs |
| D5 | GitLab token cannot be rotated | `gitlab-view.tsx:200-210` | same, plus every service that referenced the app now references a deleted row |
| D6 | Temporary password is a plaintext input | `user-dialogs.tsx:230-245` | the value is legible to anyone behind the operator, is copied to the clipboard without a "cleared" affordance, and has no forced change at first sign-in |
| D7 | TOTP secret is printed as selectable text | `security-cards.tsx:1188-1200` | the account's second factor can be photographed off the screen; no QR is offered, so the URI string is the only path |
| D8 | 2FA can be disabled with a confirm click and no factor | `security-cards.tsx:1100-1130`, `hooks.ts:324-332` (`disable({})`) | a stolen session inside the 24 h fresh window can remove the second factor permanently, the one action that most needs a step-up |
| D9 | Password change leaves other sessions alive | `change-password-card.tsx:57-61` | "I changed my password because it leaked" does not sign the attacker out |
| D10 | API keys have no scope and a fixed 90-day expiry | `security-cards.tsx:555-560`, `plugins/index.ts:86-97` | a CI key is a full account session (`enableSessionForAPIKeys: true`); it can read every service variable and rotate the platform secret, and the operator cannot narrow it |
| D11 | `secretRefs[]` is editable only at creation | `CreateService.runner-schema.ts:36`, `steps/StepRuntime.tsx:200`; no writer under `configuration/` | an operator cannot point an existing service at a different reference without recreating the service |
| D12 | Device codes state no expiry | `device-view.tsx:99,131-136` | the page cannot answer "is this code still good?"; the operator approves a request whose lifetime is unknown |
| D13 | Env var values are masked client-side only and the API returns them in clear | `environment-view.tsx:548-556,614-720` | "masked" is a CSS-level fact; anyone with the capability, a devtools panel or a HAR file reads every value; "reveal all" discloses the whole page in one click |
| D14 | Node DB URL is stored plaintext and shipped to the browser | `node-config-form.tsx:176-205` | the whole DSN, password included, is in the API response and one eye-click from visible |
| D15 | Build-log redaction only covers that deployment's env vars, and only values ≥ 4 chars | `deployment-queue.worker.service.ts:566-569`, `build-output.log.ts:12,22-30` | build args, registry credentials and any base64/JSON-escaped copy of a secret reach the log unredacted |
| D16 | Container and engine logs have no redaction at all | no `redact` in any log viewer; only `operations/audit` imports it | a container that prints its env on boot writes the secret into a surface with a wider audience than the config page |
| D17 | Container env masking misses common key names | `container-inspect-detail.ts:165` (`password\|secret\|token\|key`) | `DB_PWD`, `CREDENTIALS`, `AUTH_HEADER`, `DSN` render in clear in the inspect tab |
| D18 | Audit detail redaction is client-side | `domains/audit/redact.ts:9-10`, `audit-view.tsx:185-210` | the value is still in the JSON response; "redacted" protects the screenshot, not the reader |
| D19 | Rotation dialog sends the operator away to step up, losing the dialog | `secrets-view.tsx:370-371` ("A passkey verification in the last five minutes is required (Settings → Account)"), `:339-405` | the primary fleet action dead-ends: verify on another page, come back, re-open, re-read the consequence, retry |
| D20 | Invite creation, copy and re-send record no audit event | `invite.ts` has no `audit?.record` on create; verbs exist in the web table (`sentence.ts:29`) but no producer writes them | "who minted a link for my account?" cannot be answered |

## 5. New features & actions (not in wave-3)

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| N1 | **`SecretReveal` + inline step-up sheet** — one masked field, one `aria-pressed` eye, and a step-up prompt that runs in place | Reveal stops being a per-page invention and starts being a gate; D6, D7, D13, D14, D19 all resolve on one primitive | shared component; `/settings/secrets`, node config, service variables, user dialogs | existing `stepUpContract`; no new table | S |
| N2 | **Rotation deadline register** — one rows list of everything with a deadline (API key expiry, invite expiry, join-token countdown, provider `checkedAt`, session expiry), sorted by nearest | Answers "what breaks this week" without visiting five pages | `/settings/account/sessions` (tokens) + `/settings/integrations` (providers) | reads the five lists that already exist; no endpoint | S/M |
| N3 | **Copy-once token dialog** — masked value, Reveal, Copy, countdown, "closing this discards it", and a `token-minted` audit row naming the actor and the recipient | Makes show-once true for invitations and temp passwords, and leaves a trail | invite, set-password, API key, join token | audit producer for four verbs; `mustChangePassword` flag for temp passwords | M |
| N4 | **Invitation revoke + hash at rest** — `invite.revoke({ id })`, token stored as a digest, list returns ids only | D2 and D3 close together: the list can no longer leak a live link, and a wrong-address invite can be killed | `/settings/access` pending list | API change: `platformInvite.tokenHash`, revoke endpoint | M |
| N5 | **Log-side secret scan** — per-project value list applied to container, engine and build output at ingestion, with a `[redacted: KEY]` marker and a count in the log header | A secret that reaches stdout stops being a permanent artefact | log ingestion path; log viewer header | reuses `redactSecrets`; needs the deployment's env list at read time | M |

Deliberately not proposed here: a project/environment secret store (`PROJ-023`,
wave-3 F18), API token scopes (wave-3 J10), provider rotate dialog (16 §4.2),
the account split (28 P1). This slice only wires what those leave unwired.

## 6. Acceptance criteria + cross-slice notes

1. No credential value appears in any address bar after first read:
   `grep -rn "replaceState" apps/web/src/app/{invite,auth,device}` returns a hit
   in each, and a test asserts `location.search` has no `token`/`user_code`
   one tick after mount.
2. `invite.list` returns no `token` field; `invite.revoke({ id })` exists and a
   revoked link fails `invite.check`.
3. Every value the API cannot return twice is rendered inside `SecretReveal`;
   `grep -rn 'type="password"' apps/web/src` finds only `SecretInput`'s own
   input plus `auth/*` password fields.
4. Revealing a stored secret without a step-up inside 5 minutes fails with the
   same error the secrets module returns, and the sheet offers the step-up in
   place — no navigation required, dialog state preserved.
5. Disabling 2FA, changing the password, and rotating a provider token each
   require a step-up; changing the password offers "sign out everywhere else"
   and defaults it on.
6. `Sk-… / dk_…` keys are created with a capability ceiling and an operator-
   chosen expiry; a key without `platform.secret:rotate` gets 403 from
   `secret.rotate`.
7. An existing service's `authSecretRef` and `secretRefs[]` are editable from
   its configuration page, and the change names the services it affects.
8. Container, engine and build logs redact the values of the deployment's
   environment variables (including keys named `*_PWD`, `*_CREDENTIALS`,
   `*_DSN`, `*_AUTH`) and show a redaction count per stream.
9. The device page states the code's remaining lifetime, and approving an
   expired code says "expired" rather than "rejected".
10. A rotation whose new token fails verification leaves the old credential
    working and says so, for Cloudflare, GitLab and GitHub alike.

Cross-slice: **14** owns the `/settings` row facts (the register in N2 feeds
them); **16** owns the provider header and `ReplaceTokenDialog` (D4, D5 are its
unwired hooks); **17** owns the copy-once dialog's journey (N3); **20** owns the
mutation feedback each revoke needs; **27** owns the audit read and the new
`token-minted` verbs; **31** owns the token strip and `/auth/challenge` (D1,
D12, and the step-up sheet in N1 reuses its challenge route).
