---
page_title: "deployer_service_domain Resource"
description: |-
  Attach a verified project domain to a Deployer service.
---

# deployer_service_domain

A mapping of a verified project domain to a service. The public API can attach
and detach a mapping but cannot update one, so every configurable field forces
replacement.

## Example

```hcl
resource "deployer_service_domain" "api" {
  service_id        = deployer_service.api.id
  project_domain_id = deployer_project_domain.root.id
  subdomain         = "api"
  base_path         = "/v1"
  is_primary        = true
}
```

## Schema

### Required

- `service_id` (String)
- `project_domain_id` (String)

### Optional

- `subdomain` (String) — omitted keeps the stored value.
- `base_path` (String) — omitted keeps the stored value.
- `is_primary` (Boolean) — omitted uses false on create and keeps the stored
  value afterwards.

All optional fields force replacement when changed.

### Read-Only

- `id` (String)
- `url` (String)
- `warning` (String) — set when another service already answers on the same
  address; only returned by the attach answer, so it is not refreshed.
- `ssl_enabled` (Boolean)

## Import

```bash
terraform import deployer_service_domain.api <service-id>/<mapping-id>
```
