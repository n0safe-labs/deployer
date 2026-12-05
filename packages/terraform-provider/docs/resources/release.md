---
page_title: "deployer_release Resource"
description: |-
  Trigger a Deployer release and optionally cancel it on destroy.
---

# deployer_release

An imperative release trigger. Creating the resource starts a release;
destroying it asks the API to cancel it.

Terraform does **not** wait for the release to settle and does not fail apply
when the release fails. Observe status with `data "deployer_releases"` or in
Deployer. Every trigger field replaces the resource, which starts another
release.

## Example

```hcl
resource "deployer_release" "api" {
  service_id = deployer_service.api.id
  branch     = "main"
}

data "deployer_releases" "api" {
  service_id = deployer_service.api.id
  depends_on = [deployer_release.api]
}
```

## Schema

### Required

- `service_id` (String) — replaces on change.

### Optional

- `environment_id` (String) — project environment id. Omitted uses the runtime
  default (production, which may wait for approval). Replaces on change.
- `branch` (String) — git services only. Replaces on change.
- `commit_sha` (String) — git services only. Replaces on change.
- `tag` (String) — git services only. Replaces on change.

### Read-Only

- `id` (String) — release id.
- `status` (String) — `pending`, `awaiting_approval`, `queued`, `building`,
  `deploying`, `success`, `failed` or `cancelled`.
- `message` (String) — the trigger answer, preserved across reads.
- `summary` (String)
- `domain_url` (String)
- `created_at` (String)
- `finished_at` (String)
- `in_flight` (Boolean)
- `can_cancel` (Boolean)

## Destroy

Destroy sends `POST /releases/run/{id}/cancel`. A release that already settled
answers 409; the provider treats that as success. Because the provider cannot
reliably know a stale `in_flight` value, it always asks the API.

## Import

```bash
terraform import deployer_release.api <release-id>
```

The read restores status and timing. It does not restore the original
`environment_id`, `commit_sha` or `tag` inputs.
