---
page_title: "deployer_project_domain Resource"
description: |-
  A domain owned by a Deployer project.
---

# deployer_project_domain

A project-owned domain. The public API can add, verify and remove a domain but
cannot update one; `domain`, `verification_method` and `is_primary` force
replacement.

## Example

```hcl
resource "deployer_project_domain" "root" {
  project_id          = deployer_project.shop.id
  domain              = "example.com"
  verification_method = "txt_record"
  is_primary          = true
  verify_on_create    = true
}

output "dns_record" {
  value = "${deployer_project_domain.root.record_name} ${deployer_project_domain.root.record_value}"
}
```

## Verification

`verify_on_create` calls the verify endpoint immediately after add. DNS may not
have propagated yet, so a `false` answer is returned as the computed
`verification` status (`pending` / `failed`), not as a create error. Change the
flag or use Deployer to verify again later.

## Schema

### Required

- `project_id` (String) — replaces on change.
- `domain` (String) — replaces on change.

### Optional

- `verification_method` (String) — `txt_record` or `cname_record`; omitted uses
the API default (`txt_record`) on create and keeps the stored value afterwards.
  Replaces on change.
- `is_primary` (Boolean) — omitted uses false on create and keeps the stored
  value afterwards; replaces on change.
- `verify_on_create` (Boolean) — default false.

### Read-Only

- `id` (String)
- `verification` (String) — `pending`, `verified` or `failed`.
- `verification_token` (String)
- `allowed_subdomains` (List of String)
- `verified_at` (String)
- `last_checked_at` (String)
- `record_name` (String) — from the add answer only.
- `record_value` (String) — from the add answer only.
- `instructions` (String) — from the add answer only.

## Import

```bash
terraform import deployer_project_domain.root <project-id>/<domain-id>
```

The create-only DNS answer fields are null after import; the project read does
not repeat them.
