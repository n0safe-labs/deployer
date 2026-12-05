---
page_title: "deployer_service_variable Resource"
description: |-
  A service-scoped environment variable, with write-only secret values.
---

# deployer_service_variable

One environment variable scoped to a service and a project environment. The
service endpoint always writes a service-scoped row, so the value does not
reach sibling services.

## Example

```hcl
data "deployer_environments" "api" {
  service_id = deployer_service.api.id
}

resource "deployer_service_variable" "database_url" {
  service_id     = deployer_service.api.id
  environment_id = data.deployer_environments.api.environments[0].id
  key            = "DATABASE_URL"
  value          = var.database_url
  is_secret      = true
  description    = "Primary database"
}
```

## Secrets

`value` is sensitive. When `is_secret = true`, the API never returns the value;
the provider keeps the configured value in state and on read preserves it
instead of overwriting it with `null`. A secret is therefore write-only: after
import, `value` is null, and rotating it is an explicit configuration change.

On update, omitting `value` keeps the stored API value. That is also the only
way to edit the metadata of a secret without replacing its value.

## Schema

### Required

- `service_id` (String) — replaces the resource when changed.
- `environment_id` (String) — replaces the resource when changed. Read it from
  `deployer_environments`.
- `key` (String)
- `value` (String, Sensitive) — required by the API on create; may be empty.

### Optional

- `is_secret` (Boolean) — omitted keeps the stored/API value.
- `description` (String) — omitted keeps the stored value.

### Read-Only

- `id` (String)
- `masked` (String) — the API's safe display form.
- `has_value` (Boolean)

## Import

```bash
terraform import deployer_service_variable.database_url \
  <service-id>/<environment-id>/<variable-id>
```
