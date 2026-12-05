---
page_title: "Limitations"
description: |-
  The gaps in the public Deployer API that shape this provider.
---

# Limitations

The provider implements the public BFF contract, not the internal service
contracts. These gaps are API facts, not provider choices.

## Projects are create/read only

`bffContract.projects` has `list`, `get`, `create`, domain add/verify/remove and
resource-config read/update. It has **no project update and no project delete**.

- Changing `name`, `description` or `base_domain` makes `terraform apply` fail
  with a precise message. Import the project and change it in Deployer, or
  replace it outside Terraform.
- Destroy fails by default. Set `deletion_policy = "abandon"` to remove the
  resource from state without claiming a deletion. The project stays in
  Deployer.

## Environments have no CRUD surface

The BFF exposes environments through `GET /services/{serviceId}/environments`
and project detail. It does not publish create/update/delete environment
procedures here. Use `data "deployer_environments"` to obtain an
`environment_id` for a variable.

## Domains are add/remove, not update

Project domains and service-domain mappings have no public update procedure.

- `deployer_project_domain`: `domain`, `verification_method` and `is_primary`
  force replacement.
- `deployer_service_domain`: every configurable field forces replacement.
- Verification is an action (`verify_on_create` or a subsequent apply that
  changes that flag), not a long-running Terraform resource.

## Services

- `source` (`git` or `image`) and `project_id` are fixed for a service row.
  Changing either is refused; replace the service.
- `group_id` moves a service with `POST /groups/move-service`.
- Source fields are stored in the service's `providerConfig`; the provider
  sends a merged patch. Clearing `dockerfile_path` sends an empty string and may
  be refused by the project service if an empty path is not valid for the
  chosen builder.
- The API stores a generic `manual` builder for `auto` and `dockerfile`; after
  import, `builder` reads as `auto` unless the service is static, compose or a
  named toolchain. A configured value is retained when the remote shape is
  ambiguous.
- The service create API requires a group backed by a project. If `group_id` is
  omitted, the provider calls the idempotent `POST /groups/sync` and uses the
  project's group. This is the only write a read-side concept triggers, and it
  is why `project_id` can be used instead of `group_id`.

## API keys

- The secret is returned once. `deployer_api_key` keeps it in Terraform state;
  use an encrypted remote backend and restrict state access.
- The API can mint and revoke, not update. `name`, `role` and `expires_in_days`
  force replacement.
- Import cannot recover the secret; see [Import](import.md).

## Releases are imperative

`deployer_release` starts a release when it is created. It does **not** wait for
a terminal status and does not fail `terraform apply` when the release later
fails. Use `data "deployer_releases"` (or Deployer's UI) to observe it.

- Destroy asks the API to cancel; a release that already settled answers 409,
  which the provider treats as success.
- Every trigger field replaces the resource, which starts another release.
- This is not an idempotent desired-state deployment. It is a Terraform-shaped
  trigger for the one operation the API exposes.

## Optional fields after import

Several service fields are plain Optional attributes because the API treats them
as part of a merged `providerConfig`/`builderConfig`, not as independent
resources. After importing a service, include the optional fields you want
Terraform to own. Leaving one out makes Terraform plan it as null, and the next
apply clears the stored value. Project description/base_domain and a variable's
description are Computed so an imported row does not plan them to null.

This is normal Terraform Optional semantics; this provider does not guess that
an omitted value means "keep the remote value" for every field.

## Read-side scale

List data sources collect every page (`limit=100`) because the BFF list
envelopes differ (`items` for projects/releases, `data` for services). A very
large installation will make a data source read proportional to the number of
visible rows. Prefer scoping with `project_id`, `service_id` or `search` where
the API supports it.

## No retries and no redirects

The provider never retries. A replayed POST can start a second release. It also
refuses redirects so the token cannot be forwarded to another host.

## No Terraform CLI acceptance tests

The repository's Go tests use `httptest` fake APIs for resource and data-source
CRUD, import parsing, auth headers, pagination, error mapping, timeout,
redirect and secret handling. Running the provider against a real BFF remains an
integration step.
