---
page_title: "deployer_services Data Source"
description: |-
  Services visible to the Deployer token.
---

# deployer_services

Lists services. With `project_id`, the read uses the project detail (whose rows
are project-scoped); without it, `GET /services` is collected.

## Example

```hcl
data "deployer_services" "api" {
  project_id = deployer_project.shop.id
  name       = "api"
}
```

## Schema

### Optional

- `project_id` (String)
- `name` (String) — exact, case-insensitive filter applied after the API read.

### Read-Only

- `services` (List of Object) — id, project_id, name, description, type,
  provider_id, port, active, updated_at and latest-release fields.
