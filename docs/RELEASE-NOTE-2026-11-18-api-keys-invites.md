# Release note — API keys are scoped, invitations are hashed (2026-11-18)

Two credential surfaces changed in a way that invalidates existing values. Both are one-time migrations; nothing
needs to be done by hand.

## API keys

- A key is no longer a session. `enableSessionForAPIKeys` is `false`, and a `dk_…` key now resolves to its owner
  **restricted to the credential role it was minted with** (a platform role ranked strictly below the minter's own).
  A CI key can no longer read every service variable or rotate the platform secret unless its ceiling says so.
- Every key has an operator-chosen expiry (1–365 days). There is no "never expires".
- **Existing keys were disabled** (`apikey.enabled = false` where `metadata IS NULL`). They were minted as full
  sessions and carry no ceiling, and only their digest is stored — they cannot be narrowed retroactively.
  **Reissue them in Settings → Account → Security → API keys** and update CI/CLI secret stores. The new value is
  shown exactly once, in a copy-once dialog.
- The API key endpoints are now `apiKey.*` on the identity service (`/api-keys`), reached through the BFF.

## Invitations

- Invitations live in the identity ledger (`invitations`) with the token stored as a SHA-256 digest. The raw token
  is returned **only** by `invitation.create`.
- `invitation.list` never returns a token, and `invitation.revoke({ id })` retires a link immediately.
- The legacy Better Auth `/invite/*` plugin is no longer registered; it stored raw tokens and re-served them from
  its list endpoint.
- **Unspent legacy `platform_invite` rows were marked used** by migration `0053`. Any invitation link already sent
  from the old UI no longer works. **Re-invite those people** from Access → Invitations; the new link is shown once.
