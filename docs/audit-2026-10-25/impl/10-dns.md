# 10 — DNS & DNS providers

Scope: `apps/web/src/app/dashboard/network/dns/**`,
`apps/web/src/app/dashboard/admin/providers/dns/**`.

## Done
- Edit is offered only for `A | AAAA | CNAME | TXT` — `admin/providers/dns/cloudflare/[providerId]/_components/records-tab.tsx:361` renders the pencil only when `isEditableRecord(record)` passes; every other type (MX, SRV, CAA, NS…) has Delete only.
- `toEditableType`'s silent `'A'` coercion is gone — `record-dialog.tsx:41-54` replaces it with an `EditableType` guard and `EditableDnsRecord`; the dialog prop now accepts only a narrowed record, so a non-editable type cannot reach the form (`:68`, `:73`).
- TXT never sends `proxied: true` and has no proxy toggle — `record-dialog.tsx:84` (`proxyable = type !== 'TXT'`), `:115` (`proxied: proxyable ? proxied : false`), `:238` hides the switch for TXT (and any future non-proxyable editable type).
- Edit now declares itself as delete-then-create before the call — `record-dialog.tsx:143` explains the delete, the recreate and that a failed create leaves the record gone; the confirm button reads "Delete and recreate" (`:268`) and the success toast is "Record replaced". The existing failure text still says the original may have been removed.
- Route 53 / Google Cloud DNS are marked unsupported on the surface that lists them — `admin/providers/dns/dns-view.tsx:13` now states both are listed but cannot be connected because the API stores no credentials; their pages already render `UnavailableIntegration` with the "cannot be connected yet" alert and the no-credential reason (`google-dns/page.tsx:13`, `route53/page.tsx:13`). No pages added.
- `network/dns/**` left as the read-only lane-record audit (no writer, no route change).

## Skipped
- "TLS certificate"/"Not reported" column — lives in `network/domains/_components/domains-table.tsx:73,132-140`, owned by task 11. Note for the domains owner: the column renders a constant "Not reported" badge on every row; delete it (implementation plan §Destructive actions #6) rather than adding a certificate API.
- Route 53 / Google options in the add-domain form (N-11) — `network/domains/_components/provider-domain-form.tsx:38-42` and the unfiltered account list at `:192-223` are in the domains slice (task 11). Note: filter `PROVIDER_TYPES` to `cloudflare` and the account list by `providerType === field.value`.
- Disable Edit entirely until a `PATCH record` endpoint exists — not chosen: the requirement is per-type gating plus honest delete-then-create copy; disabling all edits would remove a working A/CNAME flow.
- Create-replacement-before-delete ordering — needs the update endpoint; no API changes allowed this wave.

## Risks
- Type is editable inside the dialog (A → CNAME etc.). That still goes through delete-then-create; worth confirming the copy reads as intended when the type changes.
- `Button` "Saving…" label unchanged while pending; the dialog stays open until both mutations settle, so a slow create after a successful delete is the risky window — verify the failure alert is visible then.
- TXT `proxied` is forced `false` client-side only; the API/contract still accepts a `proxied` flag for any of the four types.
