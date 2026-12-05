---
page_title: "deployer_domains Data Source"
description: |-
  Project domains or service domain mappings.
---

# deployer_domains

Reads domains for exactly one scope. The public API has no fleet-wide domain
list, so `project_id` or `service_id` is required.

## Example

```hcl
data "deployer_domains" "api" {
  service_id = deployer_service.api.id
}
```

## Schema

### Optional

- `project_id` (String) — project-owned domains from project detail.
- `service_id` (String) — domain mappings attached to the service.

Set exactly one.

### Read-Only

- `domains` (List of Object) with:
  - `id`, `kind` (`project` or `service`), `project_id`, `service_id`,
    `project_domain_id`, `domain`, `subdomain`, `base_path`, `url`
  - `verification`, `verification_method`, `verification_token`,
    `allowed_subdomains`, `verified_at`, `last_checked_at`
  - `primary`, `ssl_enabled`
