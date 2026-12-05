---
page_title: "Import"
description: |-
  Import existing Deployer resources into Terraform state, and what cannot be imported.
---

# Import

Import is supported where the public API can identify the resource again.

| Resource | Import ID | Read after import |
|---|---|---|
| `deployer_project` | project id | `GET /projects/{projectId}` |
| `deployer_service` | service id | `GET /services/{serviceId}`; the group is resolved from `POST /groups/tree` |
| `deployer_service_variable` | `service_id/environment_id/variable_id` | variable list for that service and environment |
| `deployer_project_domain` | `project_id/domain_id` | project detail domains |
| `deployer_service_domain` | `service_id/mapping_id` | service detail domains |
| `deployer_api_key` | key id | `GET /access/keys` (the secret is **not** recoverable) |
| `deployer_release` | release id | `GET /releases/run/{id}` |

Examples:

```bash
terraform import deployer_project.shop 4b1c…
terraform import deployer_service.api 8f2d…

terraform import deployer_service_variable.database_url \
  8f2d…/c19a…/21e0…

terraform import deployer_project_domain.root \
  4b1c…/d9a7…

terraform import deployer_service_domain.api \
  8f2d…/a71f…

terraform import deployer_api_key.ci k_01H…
terraform import deployer_release.first r_01H…
```

## What import cannot recover

- **API key secret.** The API returns the key once, at mint time. An imported
  key has a null `key` attribute until it is replaced. Because `name`, `role`
  and `expires_in_days` are also required in configuration, importing a key is
  mainly useful for state surgery, not for adopting a key without replacing it.
- **Service variable secret value.** A secret variable's value is write-only.
  Import records the row and leaves `value` null; Terraform cannot compare or
  rotate it from the imported state.
- **Project create-only fields.** A project can be imported because it is
  readable by id, but changing `name`, `description` or `base_domain` still
  fails: the public API has no project PATCH.
- **Create-only domain answers.** `record_name`, `record_value` and
  `instructions` come from the add-domain answer; a later project read does not
  repeat them. They are null after import.
- **Release trigger inputs.** A release read returns the service id and branch,
  but not the original `environment_id`, `commit_sha` or `tag` inputs. Those
  attributes stay null until configured.

## Import format validation

The provider validates compound IDs and reports an actionable error if the
format is wrong. Import uses `/` as the separator; ids themselves are UUIDs (or
opaque strings for API keys), which do not contain `/`.
