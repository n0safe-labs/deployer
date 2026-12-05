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

See [`docs/architecture/40-typescript-sdk.md`](../../docs/architecture/40-typescript-sdk.md)
for the full guide: auth convention, deploy/logs/rollback/scale examples,
error handling, timeout and abort, browser/Node notes and non-goals.

The package is ESM only. It has no Node builtin dependency and requires
`fetch`, `AbortController` and `ReadableStream` (Node 20+ or a modern browser).
