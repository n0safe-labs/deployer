---
page_title: "deployer_service Data Source"
description: |-
  One Deployer service with its group and domain mappings.
---

# deployer_service

Reads one service by id, or by exact name optionally narrowed by `project_id`.

## Example

```hcl
data "deployer_service" "api" {
  project_id = deployer_project.shop.id
  name       = "api"
}

output "api_group" {
  value = data.deployer_service.api.group_id
}
```

## Schema

### Optional

- `id` (String)
- `name` (String) — exact, case-insensitive.
- `project_id` (String) — narrows a name lookup.

Set `id` or `name`. A name that matches more than one service is an error.

### Read-Only

- `id`, `project_id`, `group_id`, `name`, `description`, `type`,
  `provider_id`, `port`, `active`, `health_check_path`
- `source` (`git`/`image`), `source_url`, `branch`, `image`, `builder_id`
- `replicas`, `created_at`, `updated_at`
- `domains` (List of Object) — id, project_domain_id, domain, subdomain,
  base_path, url, primary, ssl_enabled.

`group_id` uses `POST /groups/tree`; if that read fails the provider emits a
warning and leaves it null instead of failing the whole data source.
