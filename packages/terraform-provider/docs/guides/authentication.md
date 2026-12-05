---
page_title: "Authentication"
description: |-
  How the Deployer provider authenticates with session tokens and dk_ API keys.
---

# Authentication

The provider has one credential: `token`. It is sent on every request as
`Authorization: Bearer <token>`.

## Token kinds

| Token | Headers sent | Notes |
|---|---|---|
| Session token | `Authorization: Bearer <token>` | Any token that does not start with `dk_`. |
| API key | `Authorization: Bearer <token>` and `x-api-key: <token>` | Better Auth's API-key plugin reads `x-api-key`; the bearer spelling reaches the same verifier. |

Mint API keys in Deployer's access settings (or with
`deployer_api_key`). A key is shown once; the provider stores the secret in
Terraform state, so protect the state backend.

## Provider configuration

```hcl
provider "deployer" {
  endpoint = "https://deployer.example.com"
  token    = var.deployer_token
}
```

The same values can come from the environment:

```bash
export DEPLOYER_ENDPOINT="https://deployer.example.com"
export DEPLOYER_TOKEN="dk_live_…"
```

The provider block wins over the environment. An empty endpoint or token is a
configuration error; the provider does not fall back to an anonymous client.

## Headers

`headers` adds request headers (for example an organization or tracing header).
It is marked sensitive because a caller may need to put a non-Deployer
credential there. The provider rejects attempts to set `Authorization`,
`x-api-key`, `Accept`, `Content-Type` or `User-Agent`: those are owned by the
provider so a custom header cannot replace the credential.

## Token safety

- The token is never placed in a URL.
- Redirects are not followed, so a 3xx cannot forward the token to another host.
- An error body is redacted against the configured token and against
  `Bearer` / `Basic` / `x-api-key` / `dk_…` spellings before it reaches a
  Terraform diagnostic.
- Request headers are never copied into an error.
