---
page_title: "deployer_environments Data Source"
description: |-
  Project environments a service can be released into.
---

# deployer_environments

Reads `GET /services/{serviceId}/environments`. Environments are not a
standalone CRUD surface in the public BFF; this is how a
`deployer_service_variable` obtains an `environment_id`.

## Example

```hcl
data "deployer_environments" "api" {
  service_id = deployer_service.api.id
}

output "production_environment_id" {
  value = one([
    for env in data.deployer_environments.api.environments : env.id
    if env.name == "production"
  ])
}
```

## Schema

### Required

- `service_id` (String)

### Read-Only

- `environments` (List of Object) — id, service_id, name, slug, kind,
  description, active, require_approval, status.
