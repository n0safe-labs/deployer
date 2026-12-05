---
page_title: "deployer_projects Data Source"
description: |-
  Every Deployer project visible to the token.
---

# deployer_projects

Reads `GET /projects` and collects every page.

## Example

```hcl
data "deployer_projects" "all" {
  search = "shop"
}

output "project_ids" {
  value = { for project in data.deployer_projects.all.projects : project.name => project.id }
}
```

## Schema

### Optional

- `search` (String) — name search passed to the API.

### Read-Only

- `projects` (List of Object) with:
  - `id`, `name`, `description`, `base_domain`, `archived`, `owner_id`
  - `services`, `environments`, `members`
  - `latest_release_id`, `latest_release_status`, `latest_release_created_at`
  - `created_at`, `updated_at`
