# @deployer/env

Centralized environment variable validation for all apps using Zod.

## Policy: bootstrap and development flags only

An environment variable is allowed here only when it is an INPUT to a state the
process cannot derive because the state does not exist yet:

- **Bootstrap** — the first-boot database URL, the admin seed, a deployment's
  public identity (domain/URL/ports), image tags handed from the install to the
  scheduler, and the topology flags that say "compose owns this service".
- **Development flags** — debug scopes, React Scan, the dev auth key, disabling
  the background image scan.

Everything else is NOT an environment variable:

| Value                                                                    | Owner                                                             |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Database URL, platform/auth secrets, node identity                       | `node_config` (local SQLite), written by setup                    |
| Mesh/cluster tuning (sync cadence, trust thresholds, quorum, heartbeats) | `node_mesh_config` (local SQLite)                                 |
| GitHub OAuth / webhook / mail relay credentials                          | `app_config` (global Postgres)                                    |
| Service URLs, Redis URL, trusted origins, WebAuthn relying party         | derived from the public identity + service catalog                |
| Pool sizes, worker/scanner concurrency, timeouts                         | constants where the work happens                                  |
| Container images                                                         | release artifacts (compose builds them, setup passes the tags on) |

The rule of thumb: if changing the value changes BEHAVIOR a restart could
recompute, it does not belong in env.

## Features

- 🔒 **Production Guards**: Enforces required URLs in production, allows fallbacks in dev
- 🎯 **Type Safety**: Full TypeScript inference for all environment variables
- 🧰 **Shared Helpers**: Reusable validation utilities (guardedUrl, trimTrailingSlash, parseDebugScopes)
- 📦 **Per-App Schemas**: Separate validation for api, web, and doc apps
- ✅ **Validation Functions**: Safe and throwing variants for each app

## Usage

### API App (NestJS)

```typescript
import { validateApiEnv, apiEnvSchema, type ApiEnv } from '@deployer/env'

// In your ConfigModule
const env = validateApiEnv(process.env)

// Type-safe access
const port: number = env.API_PORT
```

### Web App (Next.js)

```typescript
import { validateWebEnv, webEnvSchema, type WebEnv } from '@deployer/env'

// Validate environment
const env = validateWebEnv(process.env)

// Type-safe access
const apiUrl: string = env.API_URL
```

### Doc App (Fumadocs)

```typescript
import { validateDocEnv, docEnvSchema, type DocEnv } from '@deployer/env'

// Validate environment
const env = validateDocEnv(process.env)
```

## Available Schemas

### `apiEnvSchema` (NestJS API)

Bootstrap:

- `SETUP_DATABASE_URL` (optional): first-boot database URL, persisted to `node_config`.
- `SETUP_AUTO` (default: false): whether the first boot may configure the database unattended.
- `ADMIN_BOOTSTRAP`, `DEFAULT_ADMIN_EMAIL`, `DEFAULT_ADMIN_PASSWORD`: first-admin bootstrap.
- `API_PORT`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `APP_URL`, `AUTH_BASE_DOMAIN`, `DEPLOYER_PREFIX`: public identity.
- `MANAGED_*`: deployment topology (which platform services compose/operator owns).
- `NODE_AGENT_*`, `NODE_LOCAL_DB_PATH`, `TRAEFIK_CONFIG_*`: mount/launch contracts.
- `*_IMAGE`: image tags produced by the install and handed to the scheduler.
- `MESH_NODE_ID`, `MESH_BOOTSTRAP_PEERS`, `GITHUB_*`, `MAIL_WEBHOOK_URL`, `AUTH_SECRET`: pre-DB bootstrap secrets.

Development:

- `NODE_ENV`, `DEV_AUTH_KEY`, `ENABLE_MASTER_TOKEN`, `DISABLE_AUTO_SCAN`, `AUTHZ_MODE`, `APP_DEBUG_CONTEXT_FILTER`.

Removed from env (and why):

- `TRUSTED_ORIGINS`, `PASSKEY_RPID`, `PASSKEY_ORIGIN` — derived from `AUTH_BASE_DOMAIN` and the app URLs.
- `DEPLOYER_REDIS_URL` — derived from the managed/supervised Redis config.
- `GLOBAL_DB_POOL_*`, `SWARM_*`, `MESH_*` tuning, `DEPLOYMENT_WORKER_CONCURRENCY`, `SCANNER_*`, `APP_DOCKER_IMAGE_SCAN_*` — constants.
- `ENABLE_DEV_BOOTSTRAP`, `ENABLE_SEEDING`, `SKIP_MIGRATIONS`, `DEFAULT_ADMIN_NAME`, `SETUP_AUTO_DATABASE_URL` — dead or duplicate.

### `webEnvSchema` (Next.js Web)

- `NEXT_PUBLIC_APP_URL` (production-required): Web app URL
- `API_URL` (production-required): API server URL
- `NEXT_PUBLIC_SHOW_AUTH_LOGS` (default: false): Enable auth logging
- `NEXT_PUBLIC_DEBUG` (optional): Debug scope patterns
- `NEXT_PUBLIC_DOC_URL`, `NEXT_PUBLIC_DOC_PORT` (optional): Documentation site
- `NODE_ENV` (default: 'development'): Environment mode
- `REACT_SCAN`, `MILLION_LINT` (optional): Development tools
- React Scan variables: `REACT_SCAN_GIT_COMMIT_HASH`, `REACT_SCAN_GIT_BRANCH`, `REACT_SCAN_TOKEN`

### `docEnvSchema` (Fumadocs)

- `NODE_ENV` (default: 'development'): Environment mode

## Validation Functions

Each schema has three validation functions:

```typescript
// Safe validation (returns Result type)
const result = validateApiEnvSafe(process.env)
if (result.success) {
    console.log(result.data)
}

// Throwing validation (throws ZodError on failure)
const env = validateApiEnv(process.env)

// Boolean check
if (apiEnvIsValid(process.env)) {
    // Environment is valid
}

// Validate specific path
const apiUrl = validateWebEnvPath(process.env.API_URL, 'API_URL')
```

## Shared Helpers

### `guardedUrl(name: string, fallback: string)`

Creates a URL validator that:

- **Production**: Requires the URL to be set, throws error if missing
- **Development/Test**: Falls back to provided value if not set

```typescript
import { guardedUrl } from '@deployer/env'

const schema = z.object({
    API_URL: guardedUrl('API_URL', 'http://localhost:3001'),
})
```

### `trimTrailingSlash(url: string)`

Removes trailing slashes from URLs for consistency.

### `parseDebugScopes(input: string)`

Parses comma-separated debug scope patterns:

- `"middleware/auth"` - exact match
- `"middleware/*"` - direct children only
- `"middleware/**"` - all nested children
- `"middleware/{auth,router,cors}/*"` - multiple sub-scopes
- `"*"` - everything

## Type Exports

```typescript
import type { ApiEnv, WebEnv, DocEnv } from '@deployer/env'
```
