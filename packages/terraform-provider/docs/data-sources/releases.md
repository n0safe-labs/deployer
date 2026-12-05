---
page_title: "deployer_releases Data Source"
description: |-
  Deployer releases with optional service, project, status and environment filters.
---

# deployer_releases

Reads `GET /releases` and collects every page. All filters are optional.

## Example

```hcl
data "deployer_releases" "failed" {
  service_id = deployer_service.api.id
  status     = "failed"
}
```

## Schema

### Optional

- `service_id` (String)
- `project_id` (String)
- `status` (String) — `pending`, `awaiting_approval`, `queued`, `building`,
  `deploying`, `success`, `failed` or `cancelled`.
- `environment` (String)
- `query` (String) — matches service names server-side.

### Read-Only

- `releases` (List of Object) — id, name, service_id, service_name, project_id,
  project_name, environment, status, source, branch, commit, image, domain_url,
  triggered_by, created_at, finished_at, duration_ms, summary, in_flight,
  can_cancel, can_retry.
