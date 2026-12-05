---
page_title: "deployer_api_key Resource"
description: |-
  Mint and revoke a Deployer API key. The secret is stored in Terraform state.
---

# deployer_api_key

A Deployer API key (`dk_…`). The API mints the secret once and never returns it
again; the provider stores it in Terraform state. **Protect the state backend.**

## Example

```hcl
resource "deployer_api_key" "ci" {
  name            = "ci-deploys"
  role            = "deployer"
  expires_in_days = 90
}

# Use the secret once, outside Terraform state if possible.
output "ci_key" {
  value     = deployer_api_key.ci.key
  sensitive = true
}
```

## Schema

### Required

- `name` (String) — replaces the key when changed.
- `role` (String) — a role name from the access catalogue; replaces the key.
- `expires_in_days` (Number) — 1–365; replaces the key.

### Read-Only

- `id` (String)
- `key` (String, Sensitive) — the secret, returned once at mint time.
- `prefix` (String)
- `role_label` (String)
- `state` (String) — `active`, `expired` or `disabled`.
- `permissions` (List of String)
- `expires_at` (String)
- `created_at` (String)
- `last_used_at` (String)

## Behaviour

- A change to `name`, `role` or `expires_in_days` revokes the old key and mints a
  new one; the new secret is a new sensitive value.
- If the key is revoked outside Terraform, refresh removes it from state and a
  plan offers to create a replacement.
- Destroy revokes the key. A missing key is treated as already revoked.
- A key cannot be updated in place: the contract has mint and revoke only.

## Import

```bash
terraform import deployer_api_key.ci <key-id>
```

The secret is not recoverable (`key` is null after import). Because the configurable fields are required and
replace on change, importing is mainly useful for state surgery; see
[Import](../guides/import.md).
