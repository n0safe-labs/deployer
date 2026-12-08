# @deployer/sdk

Typed TypeScript client for the public Deployer BFF contract.

```ts
import { DeployerClient } from '@deployer/sdk'

const deployer = new DeployerClient({
    baseUrl: 'https://deployer.example.com',
    token: process.env.DEPLOYER_TOKEN!,
})

const { items } = await deployer.projects.list({ query: { limit: 20 } })
```

Every namespace and procedure comes from `bffContract`; the SDK adds auth,
base-URL handling, a per-call deadline, normalized errors, offset/cursor
pagination helpers, a release wait helper and resumable SSE streams.

## Install

```bash
bun add @deployer/sdk
# or
npm install @deployer/sdk
```

ESM only. Node 20+ or a modern browser; it uses `fetch`, `AbortController` and
`ReadableStream` and has no Node builtin dependency.

## Auth

| Credential                | Headers                                                  |
| ------------------------- | -------------------------------------------------------- |
| Better Auth session token | `Authorization: Bearer <token>`                          |
| API key (`dk_…`)          | `Authorization: Bearer <token>` and `x-api-key: <token>` |

A base URL with credentials, a query string or a fragment is rejected. The token
never appears in a thrown message or an error body.

## Generate the API reference

```bash
bun run docs:api        # writes apps/doc/content/docs/reference/api.mdx + manifest
bun run docs:api:check  # CI: fail when the committed page is stale
```

The generator walks the contract's OpenAPI metadata, so it cannot list a route
the BFF does not mount. `prepublishOnly` builds the package and runs the check.

## Publishing

The package is released by `.github/workflows/publish-sdk.yml` from an
`sdk-vX.Y.Z` tag that matches `package.json`. `prepublishOnly` builds the ESM
entry and the declarations.

`@deployer/bff-contracts` is a workspace package. A consumer of this package
needs the same contract package resolvable in its registry; the release pipeline
must therefore publish it (or the SDK must bundle it) before the SDK is usable
outside the workspace. The repo-internal consumers (CLI, MCP server, dashboard)
resolve it through the workspace.

See [`docs/architecture/40-typescript-sdk.md`](../../docs/architecture/40-typescript-sdk.md)
for the full guide and `apps/doc/content/docs/guides/sdk.mdx` for the published
version.
