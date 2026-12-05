---
page_title: "deployer_service Resource"
description: |-
  A Deployer service with source, build and runner fields.
---

# deployer_service

A service belongs to a tree group. The public create procedure requires a group
backed by a project. Set `group_id` for an existing group, or set `project_id`
and the provider calls the idempotent `POST /groups/sync` and uses the
project's group.

## Example

```hcl
resource "deployer_service" "api" {
  project_id     = deployer_project.shop.id
  name           = "api"
  description    = "Public API"
  source         = "git"
  repository_url = "https://github.com/acme/api.git"
  branch         = "main"
  dockerfile_path = "Dockerfile"
  port           = 8080
  health_check_path = "/health"
  kind           = "application"
  start_command  = "node server.js"
  memory_limit   = "512m"
  cpu_limit      = "0.5"
  restart_policy = "on-failure"
  replicas       = 2
}

# An image service
resource "deployer_service" "redis" {
  project_id   = deployer_project.shop.id
  name         = "redis"
  source       = "image"
  image        = "redis:7-alpine"
  kind         = "database"
  port         = 6379
}
```

## Schema

### Required

- `name` (String)
- `source` (String) — `git` or `image`. Changing it replaces the service.

### Optional

- `project_id` (String) — project that owns the service. If neither
  `project_id` nor `group_id` is set, create fails. Changing it is refused.
- `group_id` (String) — tree group. If omitted, `project_id` is required and
  the project-backed group is resolved. Changing it moves the service.
- `description` (String)
- `repository_url` (String) — required for `source = "git"`.
- `provider_app_id` (String) — git app/PAT row for a private repository.
- `branch` (String) — the API stores `main` when omitted.
- `dockerfile_path` (String)
- `image` (String) — required for `source = "image"`.
- `port` (Number)
- `health_check_path` (String)
- `kind` (String) — `application`, `worker` or `database`. Changing it replaces
the service; the update schema has no type field.
- `start_command` (String)
- `memory_limit` (String) — for example `512m` or `1g`.
- `cpu_limit` (String) — cores, for example `0.5` or `2`.
- `restart_policy` (String) — `none`, `on-failure` or `any`.
- `builder` (String) — `auto`, `dockerfile`, `static`, `compose`, `nixpacks`,
  `railpack` or `buildpack`.
- `compose_file` (String)
- `compose_profiles` (List of String)
- `build_command` (String)
- `output_dir` (String)
- `index_file` (String)
- `error_page` (String)
- `build_image` (String)
- `spa_fallback` (Boolean)
- `trailing_slash` (String) — `always`, `never` or `ignore`.
- `clean_urls` (Boolean)
- `active` (Boolean) — false pauses the service.
- `replicas` (Number) — 0 parks the service without pausing it.

### Read-Only

- `id` (String)
- `provider_id` (String) — stored provider, such as `github` or
  `container-registry`.
- `created_at` (String)
- `updated_at` (String)

## Notes

- Source fields are stored in the service's `providerConfig`; the provider sends
  a merged patch on update.
- `builder` cannot distinguish an automatically detected Dockerfile from an
  explicit `dockerfile` after import. A configured value is retained when the
  remote shape is ambiguous; see [Limitations](../guides/limitations.md).
- `active` and `replicas` are read back from the service; set them explicitly
  if you want Terraform to own them.

## Import

```bash
terraform import deployer_service.api <service-id>
```

The read resolves the service's group through `POST /groups/tree`.
