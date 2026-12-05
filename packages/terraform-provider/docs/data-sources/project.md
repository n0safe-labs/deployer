---
page_title: "deployer_project Data Source"
description: |-
  One Deployer project with its services, environments and domains.
---

# deployer_project

Reads one project by id or exact name. Set exactly one of `id` or `name`.

## Example

```hcl
data "deployer_project" "shop" {
  name = "shop"
}

output "service_names" {
  value = [for service in data.deployer_project.shop.services : service.name]
}
```

## Schema

### Optional

- `id` (String)
- `name` (String) — exact, case-insensitive match. An ambiguous name is an
  error; use `id`.

At least one must be set. If both are set, the id is read.

### Read-Only

- `id`, `name`, `description`, `base_domain`, `archived`, `owner_id`
- `service_count`, `environment_count`, `member_count`
- `created_at`, `updated_at`
- `services` (List of Object) — id, project_id, name, description, type,
  provider_id, port, active, updated_at and latest-release fields.
- `environments` (List of Object) — id, service_id, name, slug, kind,
  description, active, require_approval, status.
- `domains` (List of Object) — project-owned domains, with verification fields
  and `kind = "project"`.
