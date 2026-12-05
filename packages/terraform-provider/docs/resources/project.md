---
page_title: "deployer_project Resource"
description: |-
  A Deployer project. Create and read only; the public API has no project update or delete.
---

# deployer_project

A Deployer project.

The public API supports **create and read** only. There is no project update or
delete in `bffContract.projects`, so changing `name`, `description` or
`base_domain` fails with a precise diagnostic, and destroy refuses unless
`deletion_policy = "abandon"` is set.

## Example

```hcl
resource "deployer_project" "shop" {
  name        = "shop"
  description = "The shop platform"
  base_domain = "apps.example.com"
}
```

## Schema

### Required

- `name` (String) — project name, 1–100 characters.

### Optional

- `description` (String) — omitted keeps the stored value.
- `base_domain` (String) — omitted keeps the stored value.
- `deletion_policy` (String) — `"error"` (default) refuses destroy because the
  API has no delete; `"abandon"` removes the resource from Terraform state and
  leaves the project in Deployer.

### Read-Only

- `id` (String)
- `archived` (Boolean)
- `owner_id` (String)
- `services` (Number)
- `environments` (Number)
- `members` (Number)
- `latest_release_id` (String)
- `latest_release_status` (String)
- `latest_release_created_at` (String)
- `created_at` (String)
- `updated_at` (String)

## Import

```bash
terraform import deployer_project.shop <project-id>
```

After import, changing `name`, `description` or `base_domain` still fails for
the same API reason. Change the project in Deployer and run
`terraform plan -refresh-only` (or `terraform apply -refresh-only`) to accept the
new remote value.
