---
page_title: "Deployer Provider"
description: |-
  Manage Deployer projects, services, variables, domains, API keys and releases through the public BFF API.
---

# Deployer provider

The Deployer provider talks to the public Deployer BFF API. It is written against
the same oRPC contract that serves `/openapi.json`, so every operation it calls
is a published procedure rather than an internal service route.

## Example

```hcl
terraform {
  required_providers {
    deployer = {
      source  = "deployer/deployer"
      version = "~> 0.1"
    }
  }
}

provider "deployer" {
  endpoint        = "https://deployer.example.com"
  token           = var.deployer_token # sensitive; prefer DEPLOYER_TOKEN
  request_timeout = "30s"

  headers = {
    "X-Organization" = "acme"
  }
}
```

## Schema

### Optional

- `endpoint` (String) — base URL of the BFF, for example
  `https://deployer.example.com` or `http://localhost:3001`. A path prefix is
  kept. May be set with `DEPLOYER_ENDPOINT`.
- `token` (String, Sensitive) — Deployer session token or API key (`dk_…`). May
  be set with `DEPLOYER_TOKEN`. See [authentication](guides/authentication.md).
- `headers` (Map of String, Sensitive) — additional request headers. The
  provider owns `Authorization`, `x-api-key`, `Accept`, `Content-Type` and
  `User-Agent`; setting one of those is an error so the token cannot be
  overridden or leaked.
- `request_timeout` (String) — deadline for one request, as a Go duration
  (`30s`, `2m`). Default `30s`; `0` disables the provider deadline. The
  Terraform operation's context still applies its own cancellation.

## Authentication

Every request sends `Authorization: Bearer <token>`. When the token starts with
`dk_` (a Better Auth API key), the provider also sends `x-api-key: <token>`,
because the platform's API-key plugin reads that header and two existing clients
use both spellings. A session token is only sent as a bearer token.

The token never appears in a URL, a diagnostic, an error body, or a log line.
Response bodies and transport errors are redacted before they reach Terraform.

## What to read next

- [Installation](guides/installation.md)
- [Import](guides/import.md)
- [Limitations](guides/limitations.md)
- [API operations](api-operations.md)
- [Resources](resources/project.md) and [data sources](data-sources/projects.md)
