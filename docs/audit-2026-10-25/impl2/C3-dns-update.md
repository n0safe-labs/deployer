# C3 — DNS record update + provider token replacement

## Contracts (`packages/contracts/fleet/modules/providers/dns`)
- `cloudflare/contracts.ts`: `cloudflareUpdateRecordContract` — `PATCH /dns/cloudflare/{providerId}/zones/{zoneId}/records/{id}`,
  body = the create schema (type/name/content/ttl/proxied), output = `cloudflareDnsRecordSchema`. Added to
  `cloudflareProviderContract.updateRecord`.
- `shared/contracts.ts`: `replaceDnsProviderTokenContract` — `POST /dns/providers/{id}/token`,
  body `{ apiToken }`, output `dnsProviderSchema`. Added to `dnsProviderAppContract.replaceToken`.
- `dns/index.ts`: registered `replaceToken` on the real router (`dnsProvidersContract`). Without this the
  procedure has no public surface — the aggregated map is not the router.
- Edit is limited to the four create types; the server also refuses a type change, so MX/SRV/CAA cannot be
  rewritten as an A record.

## API (`apps/api/tier/fleet/.../providers/dns`)
- `CloudflareDnsProviderService.updateRecord`: reads the stored record first (`dns.records.get`), rejects a
  non-editable stored type and a submitted type that differs, then `dns.records.update`. No delete-then-create.
- `CloudflareAppService.replaceToken`: verifies the new token (`user.tokens.verify`) **before** any write, keeps the
  stored `accountEmail`, re-resolves `accountId`, then one `updateById`; clears the state cache and returns the
  fresh view. A rejected token leaves the old credential untouched.
- `cloudflare.helpers.ts`: `buildRecordFields` shared by create/update; TXT now always sends `proxied: false`.
- Controllers: `CloudflareController.updateRecord`, `DnsProvidersController.replaceToken` (same role gate).
- `dns-authorization.spec.ts`: both procedures added to the 403 matrix.

## Web
- `apps/web/src/domains/dns-providers/{endpoints,hooks,invalidations}.ts`: `cloudflareUpdateRecord`,
  `replaceToken`; record mutations share one zone-record invalidation helper.
- `.../admin/providers/dns/cloudflare/[providerId]/_components/record-dialog.tsx`: edit uses `updateRecord`
  (no delete), type select disabled while editing, "Save changes", failure copy no longer says the record may be gone.
  Edit was already gated to A/AAAA/CNAME/TXT by `isEditableRecord` in `records-tab.tsx`.

## Not done
- **Token replacement UI.** The form belongs to the provider detail (`cloudflare-configure-dialog.tsx` /
  `cloudflare-account-view.tsx`), which is outside this task's paths and is scheduled to move to
  `network/providers`. `useReplaceDNSProviderToken()` is ready; wiring is `mutateAsync({ params: { id }, body: { apiToken } })`.
- GitLab/GitHub: untouched. GitHub has `githubAppUpdate`; **GitLab has no update contract at all**
  (`code/gitlab/contracts.ts`), so "replace token" there still needs a contract first — different package.

## Coordinator must fix
1. `apps/api/tier/bff/src/modules/delegation/generated/providers.delegation.ts` was hand-edited with the two
   delegations (`dns_replaceToken`, `dns_cloudflare_updateRecord`), because `python3 scripts/gen-bff-delegation.py`
   rewrites all 22 files in a non-prettier style (semicolons, double quotes). Run the generator then `bun fmt`.
2. Observed while there (pre-existing, not this task): HEAD's generated `mesh.delegation.ts` lacks
   `listJoinTokens`/`revokeJoinToken` (they exist in `meshContract` and in `MeshViewService`), and
   `project.delegation.ts` lacks `transferOwnership`. Regeneration emits them.
3. `docs/ORPC-TYPE-CONTRACTS.md`: entry appended.
