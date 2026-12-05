# Deployer Terraform provider

A Terraform provider for the **public Deployer BFF API**. It is hand-written
against the oRPC/OpenAPI surface in
`apps/api/tier/bff/src/orpc/openapi.ts` and `packages/contracts/bff`; the exact
operations it calls are listed in [`docs/api-operations.md`](docs/api-operations.md).

The provider is deliberately narrow: it exposes the lifecycle the public API
actually supports and refuses to pretend an operation exists. In particular,
the BFF has **no project update or project delete**, so `deployer_project` is
create/read/import only and has a `deletion_policy` for an honest destroy.

## What is implemented

| Kind | Name | Lifecycle |
|---|---|---|
| resource | `deployer_project` | create, read, import; no update/delete in the API |
| resource | `deployer_service` | create, read, update, delete, import |
| resource | `deployer_service_variable` | create, read, update, delete, import; secret-aware |
| resource | `deployer_project_domain` | create, read, delete, import; verify action on create |
| resource | `deployer_service_domain` | create, read, delete, import |
| resource | `deployer_api_key` | create, read, revoke, import; secret in state |
| resource | `deployer_release` | trigger, read, cancel on destroy, import |
| data source | `deployer_project` / `deployer_projects` | read |
| data source | `deployer_service` / `deployer_services` | read |
| data source | `deployer_releases` | read |
| data source | `deployer_nodes` | read |
| data source | `deployer_domains` | read (project or service scope) |
| data source | `deployer_environments` | read (service scope) |

## Build and test

```bash
cd packages/terraform-provider
go build ./...
go test ./...
go vet ./...
```

The tests use `httptest` fake APIs. They exercise create/read/update/delete,
import parsing, auth headers, pagination, error mapping, timeout/redirect
behavior, and secret-field handling; no Terraform CLI acceptance tests are
required.

## Local development install

```bash
go build -o terraform-provider-deployer .
```

Then point Terraform at this directory with a CLI config:

```hcl
# ~/.terraformrc
provider_installation {
  dev_overrides {
    "deployer/deployer" = "/absolute/path/to/packages/terraform-provider"
  }
  direct {}
}
```

Run `terraform plan` with the override active. Terraform warns that the
provider is overridden; that is expected. See
[`docs/guides/installation.md`](docs/guides/installation.md) for a normal
release/mirror install.

## Quick start

```hcl
terraform {
  required_providers {
    deployer = {
      source = "deployer/deployer"
    }
  }
}

provider "deployer" {
  endpoint = "https://deployer.example.com"
  token    = var.deployer_token # or DEPLOYER_TOKEN
}

resource "deployer_project" "shop" {
  name = "shop"
}

resource "deployer_service" "api" {
  project_id     = deployer_project.shop.id
  name           = "api"
  source         = "git"
  repository_url = "https://github.com/acme/api.git"
  branch         = "main"
  port           = 8080
}

data "deployer_environments" "api" {
  service_id = deployer_service.api.id
}

resource "deployer_service_variable" "database_url" {
  service_id     = deployer_service.api.id
  environment_id = data.deployer_environments.api.environments[0].id
  key            = "DATABASE_URL"
  value          = var.database_url
  is_secret      = true
}
```

## Documentation

- [`docs/index.md`](docs/index.md) — provider configuration and auth
- [`docs/guides/installation.md`](docs/guides/installation.md) — local override and release install
- [`docs/guides/import.md`](docs/guides/import.md) — import IDs and gaps
- [`docs/guides/limitations.md`](docs/guides/limitations.md) — what the public API does not support
- [`docs/api-operations.md`](docs/api-operations.md) — exact HTTP operations the provider calls
- [`docs/resources/`](docs/resources) and [`docs/data-sources/`](docs/data-sources) — per-type reference
