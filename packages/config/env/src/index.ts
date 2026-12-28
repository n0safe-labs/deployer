import zod from 'zod/v4'

import {
    DEFAULT_API_PORT,
    LOCAL_API_FALLBACK,
    LOCAL_APP_FALLBACK,
} from './constants'
import { guardedUrl, parseDebugScopes, trimTrailingSlash } from './utils'

import { PINNED_DOOR_IMAGE } from './pinned-image'
import { productionSecretProblems } from './production-secrets'

export * from './deployer'

// ============================================================================
// Shared Environment Variables
// ============================================================================

/**
 * Shared environment variables used across multiple apps
 */
const sharedEnvVars = {
    NEXT_PUBLIC_APP_URL: guardedUrl('NEXT_PUBLIC_APP_URL', LOCAL_APP_FALLBACK),
    NODE_ENV: zod
        .enum(['development', 'production', 'test'])
        .default('development'),
}

interface BooleanEnvTokenBuckets {
    strings?: readonly string[]
    numbers?: readonly number[]
    booleans?: readonly boolean[]
}

interface BooleanEnvOptions {
    true?: BooleanEnvTokenBuckets
    false?: BooleanEnvTokenBuckets
    /**
     * What an EMPTY string means. Compose renders an unset `${FLAG:-}` as `''`
     * rather than an absent key, so the parser has to map it to something.
     * Defaults to `false` (an empty flag is off); a flag whose schema default is
     * `true` passes `{ empty: true }` so a compose placeholder does not override
     * that default.
     */
    empty?: boolean
}

type BooleanEnvPrimitiveToken = string | number | boolean

const DEFAULT_BOOLEAN_ENV_OPTIONS: Required<BooleanEnvOptions> = {
    empty: false,
    true: {
        strings: ['1', 'true', 'yes', 'on'],
        numbers: [1],
        booleans: [true],
    },
    false: {
        strings: ['0', 'false', 'no', 'off'],
        numbers: [0],
        booleans: [false],
    },
}

const flattenBooleanTokens = (
    buckets?: BooleanEnvTokenBuckets
): BooleanEnvPrimitiveToken[] => {
    if (!buckets) {
        return []
    }

    return [
        ...(buckets.strings ?? []),
        ...(buckets.numbers ?? []),
        ...(buckets.booleans ?? []),
    ]
}

const normalizeBooleanToken = (token: BooleanEnvPrimitiveToken): string => {
    if (typeof token === 'string') {
        return token.trim().toLowerCase()
    }

    return String(token).trim().toLowerCase()
}

const normalizeBooleanTokenList = (
    tokens: readonly BooleanEnvPrimitiveToken[]
): Set<string> => {
    const normalized = new Set<string>()
    for (const token of tokens) {
        normalized.add(normalizeBooleanToken(token))
    }
    return normalized
}

/** Trim a string env value; absent/empty stays absent. */
const trimOptionalString = (value: unknown): string | undefined => {
    if (value === undefined || value === '') return undefined
    if (typeof value === 'string') return value.trim()
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    return undefined
}

/**
 * Optional string that also tolerates an EMPTY string (compose passes
 * `${VAR:-}` which yields ""). Empty/absent → undefined (the supervisor
 * falls back to its default resolution).
 */
const emptyableString = (minLength = 1) =>
    zod.preprocess(trimOptionalString, zod.string().min(minLength).optional())

export { emptyableString }

/**
 * A boolean env flag, tolerant of the many spellings a deployment produces.
 *
 * ── IDEMPOTENT BY DESIGN: THIS IS WHY IT MUST BE REUSED, NOT REINVENTED ───────
 * `EnvService` validates TWICE on purpose — once through ConfigModule's
 * `validate` hook, then again by re-reading each key through the schema (see
 * `@deployer/environment`). So a flag parser is fed its OWN OUTPUT on the second pass.
 *
 * A `z.enum(["true","false"]).transform(...)` is NOT idempotent: the first pass
 * yields the boolean `false`, which the second pass rejects — `Invalid enum
 * value, expected 'true' | 'false' | ..., received false` — and the app dies at
 * boot with a bare `[ZodError]`. Accepting `boolean` as an input (below) is what
 * makes a re-parse a no-op.
 *
 * EXPORTED for the same reason: an app that writes its own boolean parser will
 * reproduce that bug.
 */
export const booleanEnv = (options: BooleanEnvOptions = {}) => {
    const trueTokens = normalizeBooleanTokenList([
        ...flattenBooleanTokens(DEFAULT_BOOLEAN_ENV_OPTIONS.true),
        ...flattenBooleanTokens(options.true),
    ])
    const falseTokens = normalizeBooleanTokenList([
        ...flattenBooleanTokens(DEFAULT_BOOLEAN_ENV_OPTIONS.false),
        ...flattenBooleanTokens(options.false),
    ])

    return zod.preprocess((value) => {
        if (value === undefined || value === null) {
            return value
        }

        // Compose renders an unset `${FLAG:-}` as an EMPTY string, not an absent
        // key. Zod's `.optional()`/`.default()` wrap this preprocess, so they
        // never see the empty string and cannot supply absence/default; map it
        // here instead. Defaults to `false` because an empty boolean flag is off;
        // `{ empty: true }` keeps a schema default of `true` intact.
        if (value === '') {
            return options.empty ?? false
        }

        if (
            typeof value !== 'string' &&
            typeof value !== 'number' &&
            typeof value !== 'boolean'
        ) {
            return value
        }

        const normalizedValue = normalizeBooleanToken(value)

        if (trueTokens.has(normalizedValue)) {
            return true
        }

        if (falseTokens.has(normalizedValue)) {
            return false
        }

        return value
    }, zod.boolean())
}

// ============================================================================
// Environment Variable Schemas by App
// ============================================================================

export const apiEnvSchema = zod
    .object({
        // BOOTSTRAP database. There is exactly ONE key: the URL the first boot
        // may persist into `node_config`. It is never read at runtime after
        // that — the database URL comes from the local SQLite row.
        SETUP_DATABASE_URL: zod.string().min(1).optional(),
        // The node's OWN SQLite state file (`node_config`, `cluster_node`).
        // Exists from the first millisecond, before the swarm and before the
        // global Postgres, so it is the platform's pre-setup source of truth.
        // Read by the app and passed to `LocalDatabaseModule.forRoot` — the
        // shared package no longer reads an env var or guesses a default path.
        NODE_LOCAL_DB_PATH: zod.string().default('/app/data/local.db'),
        NODE_LOCAL_DB_ENABLED: booleanEnv({ empty: true }).default(true),
        // off = agent-first over local SQLite, prefer = projection then agent/local, projection = projection only.
        NODE_CONFIG_SOURCE: zod
            .enum(['off', 'prefer', 'projection'])
            .default('prefer'),
        NODE_CONFIG_PROJECTION_PATH: zod.preprocess(
            trimOptionalString,
            zod
                .string()
                .min(1)
                .default('/run/deployer-secrets/node-secrets.json')
        ),
        // Role catalogue source. `auto` (default) derives it from `DB_SERVICE`: `database` only
        // for identity, the `identity` endpoint for every non-identity service/process (its own
        // database has no `roles` tables). `database` stays selectable for identity, but a
        // non-identity service/process that sets it is refused at boot (enforced by the authz
        // source resolver, not this schema). `identity` always asks identity's catalogue endpoint.
        ROLE_CATALOGUE_SOURCE: zod
            .enum(['auto', 'database', 'identity'])
            .default('auto'),
        // Database-per-service is mandatory for the five database services: each gets its own
        // database (`<service>_db`, role `<service>`), derived from `DB_SERVICE` and the credentials
        // below. A container holds only its OWN credentials, never another service's. There is no
        // mode variable: every database service is always split. The names match `DB_SERVICES` in
        // `service-database.ts`. The BFF is stateless: no `DB_SERVICE`, no database, and no DB
        // credentials.
        DB_SERVICE: zod
            .enum(['identity', 'project', 'runtime', 'fleet', 'health'])
            .optional(),
        // Generic per-process credentials; per-service URLs/replicas are read dynamically by
        // `service-database.ts`. The password keys are declared here so production secret validation
        // can reject dev placeholders before the split resolver reads them.
        SERVICE_DB_URL: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        SERVICE_DB_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        SERVICE_DB_IDENTITY_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        SERVICE_DB_PROJECT_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        SERVICE_DB_RUNTIME_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        SERVICE_DB_FLEET_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        SERVICE_DB_HEALTH_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        // The orchestrator is the single migrator in compose/swarm: a service only VERIFIES
        // its schema at boot and fails closed when stale. `true` is the standalone/dev fallback that
        // APPLIES `migrations/services/<DB_SERVICE>` during the service's own boot.
        SERVICE_DB_MIGRATE_ON_BOOT: booleanEnv().default(false),
        // Platform database is mandatory: `platform_db` (role `platform`) is provisioned by the
        // orchestrator from `PLATFORM_DB_PASSWORD` (or an explicit `PLATFORM_DB_URL`). There is no
        // mode variable: platform_db is always separate.
        PLATFORM_DB_URL: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),
        PLATFORM_DB_PASSWORD: zod.preprocess(
            trimOptionalString,
            zod.string().min(1).optional()
        ),

        // ─── Config repository (FEAT-160) ──────────────────────────────────
        // A local git repository on a volume. `apply` reads it; nothing writes
        // to it except the operator's own commits and a fast-forward sync.
        CONFIG_REPO_PATH: zod.string().default('/app/data/config-repo'),
        /** Optional GitHub (or any git) remote; sync is fetch + fast-forward only. */
        CONFIG_REPO_REMOTE_URL: zod.string().optional(),
        CONFIG_REPO_BRANCH: zod.string().default('main'),
        /**
         * Who may move the desired-state head. Comma-separated. A signed commit
         * whose `%GK` fingerprint matches wins; otherwise the author email must
         * be trusted. With neither list set, nothing is trusted.
         */
        CONFIG_REPO_TRUSTED_SIGNERS: zod.string().default(''),
        CONFIG_REPO_TRUSTED_AUTHORS: zod.string().default(''),
        /**
         * Explicit opt-out of the trust check (single-operator dev installs).
         * Off by default: a repository that can rewrite every project is not
         * something to leave open because a key was never configured.
         */
        CONFIG_REPO_ALLOW_UNTRUSTED: booleanEnv().default(false),

        // ─── Setup onboarding (hosted by the orchestrator) ─────────────────
        // The setup app is a view + proxy now; the wizard's state, gate, stream,
        // cluster and handover live in the orchestrator. These keys are NOT
        // repeated in the setup app's own schema.
        //
        /** Port the setup UI listens on. Internal only — Traefik fronts it. */
        SETUP_APP_PORT: zod.coerce.number().int().positive().default(3016),
        /**
         * `dev` waits for the API (compose manages it); `prod` creates the API as a
         * swarm service from `DEPLOYER_API_IMAGE`.
         */
        SETUP_MODE: zod.enum(['dev', 'prod']).default('dev'),
        /** Where the full API answers, in dev. Unused in prod (setup creates it). */
        SETUP_API_URL: zod.string().optional(),

        // API
        API_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(DEFAULT_API_PORT),
        NEXT_PUBLIC_API_URL: guardedUrl(
            'NEXT_PUBLIC_API_URL',
            LOCAL_API_FALLBACK
        ),
        /**
         * The port the web app (the console) listens on INSIDE the platform network.
         *
         * The ingress writes `http://<web-target>:<this port>` into the console route. A compose
         * stack names its own dashboard port here; a managed web falls back to the platform's
         * fixed internal port when this is unset.
         */
        NEXT_PUBLIC_APP_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .optional(),
        DOCKER_HOST: zod.string().optional(),
        DOCKER_PORT: zod.coerce.number().int().min(1).max(65535).optional(),

        // Web App URLs (for trusted origins)
        APP_URL: zod.url().optional(), // Private Docker network URL

        // Managed-web tunnel: which Cloudflare provider app owns the web's
        // dedicated tunnel (default: first tunnel-capable app).

        // Authentication. The platform secret is generated on a node's first boot and shared through the join
        // (SEC-100); `AUTH_SECRET` remains only for the legacy column reader and the one-time import of an old root.
        AUTH_SECRET: zod.string().optional(),
        // Declared so production secret validation sees them; the auth factories read them from process env.
        BETTER_AUTH_SECRET: zod.string().optional(),
        ACTOR_CLAIM_SECRET: zod.string().optional(),
        // Who owns the Better Auth server. `local` (default) builds it from THIS process's database, which only identity
        // owns; `remote` forwards each caller credential to identity's internal introspection contract and constructs no
        // Better Auth instance. Every non-identity database service must use `remote` with AUTH_SERVICE_URL; the
        // cross-field guard below refuses a configuration that cannot verify a session (fail closed at boot).
        AUTH_PROVIDER: zod.enum(['local', 'remote']).default('local'),
        /** Identity's base URL; required when `AUTH_PROVIDER=remote` (e.g. `http://svc-identity:3102`). */
        AUTH_SERVICE_URL: zod.preprocess(
            trimOptionalString,
            zod.url().optional()
        ),
        // The installer-issued setup claim. The setup app forwards it as
        // `x-setup-claim`; the orchestrator accepts it when present and falls back
        // to the HMAC of AUTH_SECRET for a bare compose install.
        SETUP_CLAIM_TOKEN: zod.string().optional(),
        AUTH_BASE_DOMAIN: zod.string().optional(),
        // WebAuthn relying-party coordinates. The RP ID must be the PARENT domain (the page runs on the web origin,
        // the API answers on `api.<domain>`); pin both when the public hostnames do not follow AUTH_BASE_DOMAIN.
        // HTTP relay for outbound mail (`AUTH-015`). Absent means no transport: production sends nothing.
        MAIL_WEBHOOK_URL: zod.url().optional(),
        // ─── Outbound SMTP for the `email` notification channel ──────────────
        // All optional: an install without mail is a named `not_configured`
        // delivery result, not a boot failure. The transport validates the
        // combination (STARTTLS vs implicit TLS, user+pass together, from address)
        // at send time and reports `misconfigured` without echoing a secret.
        SMTP_HOST: emptyableString().optional(),
        SMTP_PORT: emptyableString().optional(),
        SMTP_SECURE: emptyableString().optional(),
        SMTP_STARTTLS: emptyableString().optional(),
        SMTP_USER: emptyableString().optional(),
        // NOT trimmed: leading/trailing spaces can be part of a password.
        SMTP_PASS: zod.string().optional(),
        SMTP_FROM: emptyableString().optional(),
        SMTP_REPLY_TO: emptyableString().optional(),
        // Platform-wide operator chat relay: deployment success/failure and schedule
        // failures. Absent (or empty) means disabled; it is not a project channel.
        // Set `DEPLOYER_NOTIFY_WEBHOOK_SECRET` to sign the body (HMAC-SHA256).
        DEPLOYER_NOTIFY_WEBHOOK_URL: zod.preprocess(
            trimOptionalString,
            zod.url().optional()
        ),
        DEPLOYER_NOTIFY_WEBHOOK_SECRET: emptyableString().optional(),
        // GitHub sign-in. The factory only registers the provider when both are present.
        GITHUB_CLIENT_ID: zod.string().optional(),
        GITHUB_CLIENT_SECRET: zod.string().optional(),
        DEV_AUTH_KEY: zod.string().optional(),
        DRIZZLE_GATEWAY_MASTERPASS: zod.string().optional(),
        // Compose passes `${DEFAULT_ADMIN_EMAIL:-}`, i.e. "" when unset — which the
        // email check rejected and killed every API boot with a bare `[ZodError]`.
        DEFAULT_ADMIN_EMAIL: zod.preprocess(
            (value) =>
                typeof value === 'string' && value.trim() === ''
                    ? undefined
                    : value,
            zod.email().optional()
        ),
        DEFAULT_ADMIN_PASSWORD: zod.string().optional(),
        // Dev-only auth bypass doors (master token, login-as). STRICT: `"false"`
        // must be false — `zod.coerce.boolean()` made every non-empty string true,
        // so `ENABLE_MASTER_TOKEN=false` was the same as `=true`. Absent means
        // absent; the auth factory also refuses to register these plugins in
        // production regardless of this value.
        ENABLE_MASTER_TOKEN: booleanEnv().optional(),

        // ─── API-centric platform deployment (api-centric-deployment-architecture) ───
        // DEPLOYER_PREFIX drives the Traefik hostname grammar:
        //   "" (empty) → api.deployer.localhost / web.deployer.localhost
        //   "acme"     → api.acme.deployer.localhost / app.acme.deployer.localhost
        // Empty string is the zero-value for "no prefix segment" — no sentinel needed.
        DEPLOYER_PREFIX: zod
            .string()
            .trim()
            .regex(
                /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/,
                'prefix must be lowercase alphanumerics/dashes and not start or end with a dash'
            )
            .or(zod.literal(''))
            .default(''),
        /**
         * The network a deployed container joins when it asks for `bridge` (the stored
         * default) — the one this node's ingress is on. Empty means "the platform
         * overlay", which is where a swarm-managed ingress lives; a compose stack
         * names its own network here instead, because its ingress joins that one.
         */
        DEPLOYER_RUNTIME_NETWORK: zod.string().trim().min(1).optional(),
        // ─── Kubernetes / Nomad runtime runners ───────────────────────────────
        // Explicit cluster API (in-cluster mode uses the injected KUBERNETES_SERVICE_*).
        KUBERNETES_API_URL: zod.string().trim().min(1).optional(),
        KUBERNETES_TOKEN: zod.string().optional(),
        KUBERNETES_CA_FILE: zod.string().trim().min(1).optional(),
        // Overrides the namespace saved on the runner config when both exist.
        KUBERNETES_NAMESPACE: zod.string().trim().min(1).optional(),
        // An ingress/LB URL the platform Traefik can dial; absent uses the in-cluster
        // Service DNS name (only reachable from inside the Kubernetes cluster).
        KUBERNETES_ROUTE_BASE_URL: zod.string().trim().min(1).optional(),
        // Injected by Kubernetes into every pod; read for in-cluster credentials.
        KUBERNETES_SERVICE_HOST: zod.string().trim().min(1).optional(),
        KUBERNETES_SERVICE_PORT: zod.string().trim().min(1).optional(),
        // Nomad HTTP API (required to deploy with the nomad runner).
        NOMAD_ADDR: zod.string().trim().min(1).optional(),
        NOMAD_TOKEN: zod.string().optional(),
        NOMAD_NAMESPACE: zod.string().trim().min(1).optional(),
        NOMAD_DATACENTER: zod.string().trim().min(1).optional(),
        // An ingress/LB URL Traefik can dial; absent uses the allocation's node address.
        NOMAD_ROUTE_BASE_URL: zod.string().trim().min(1).optional(),
        // Dev side-by-side marker: a web app is already running outside the
        // API's supervision (dev:local, dev:web). The API must NOT spawn its
        // own managed web container and must NOT serve the /manage/web-app page.
        MANAGED_WEB_APP_EXTERNAL: booleanEnv().default(false),
        // Seed value for the managed_web_app.enabled platform flag. The DB wins
        // after first boot; this only seeds the initial state.
        MANAGED_WEB_APP_ENABLED: booleanEnv({ empty: true }).default(true),
        // Image override for the API-spawned managed web container.
        // Default: same release tag as the API image (compatibility guarantee).
        MANAGED_WEB_APP_IMAGE: zod.string().min(1).optional(),
        // Web container name on the PLATFORM network that serves
        // web.<prefix>deployer.localhost (explicit). Compose side-by-side
        // stacks pass their web container/alias (e.g. `web-dev`); prod can
        // leave it empty → the managed web container is used when enabled.
        DEPLOYER_WEB_TARGET: emptyableString().optional(),
        // ── TIER PROVISIONING ─────────────────────────────────────────────────
        // The delivery axes and the release the running image belongs to. The
        // upgrade coordinator compares DEPLOYER_RELEASE_VERSION with its plan, so
        // this is how a replaced orchestrator proves it is the target build.
        DEPLOYER_ENV: zod.enum(['production', 'local']).default('production'),
        DEPLOYER_IMAGE_SOURCE: zod.enum(['registry', 'local-build']).optional(),
        DEPLOYER_RELEASE_VERSION: emptyableString(),
        DEPLOYER_VERSION: emptyableString(),
        DEPLOYER_RELEASE_MANIFEST_URL: emptyableString(),
        // Comma-separated signed channel indexes for the upgrade screen's update
        // check. A deployment that publishes stable and beta separately names both;
        // when unset the single manifest URL is read as the one source.
        DEPLOYER_RELEASE_CHANNEL_INDEX_URLS: emptyableString().optional(),
        DEPLOYER_LOCAL_STACK: zod
            .enum(['compose-prod', 'compose-dev', 'native'])
            .optional(),
        // The boot authority schedules the BFF + services as swarm services, so
        // it is the process that reads these now. Each image is a SEPARATE tag so
        // one service can be pinned without rebuilding the others; they are
        // OPTIONAL because a compose-owned profile owns the tier itself.
        DEPLOYER_BFF_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_ORCHESTRATOR_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_HEALTH_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_IDENTITY_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_PROJECT_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_FLEET_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_RUNTIME_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_JOBS_IMAGE: zod.string().optional(),
        DEPLOYER_SVC_AGENT_IMAGE: zod.string().optional(),
        // Standalone per-scope worker images. Versions stay raw process.env keys
        // (DEPLOYER_WORKER_<SCOPE>_VERSION), read by the upgrade coordinator.
        DEPLOYER_WORKER_EXECUTION_IMAGE: zod.string().optional(),
        DEPLOYER_WORKER_DELIVERY_IMAGE: zod.string().optional(),
        DEPLOYER_WORKER_MAINTENANCE_IMAGE: zod.string().optional(),
        DEPLOYER_WORKER_RECONCILIATION_IMAGE: zod.string().optional(),
        DEPLOYER_DIRECT_PROXY_IMAGE: zod.string().optional(),
        // ── TIER HA / SHARED RATE LIMIT ──────────────────────────────────────
        // Opt-in HA. The orchestrator reads the flag to choose replica counts and
        // forwards it; each app uses it only for its own non-leader duties.
        DEPLOYER_TIER_HA: booleanEnv().default(false),
        // Stateless apps (health, identity, project). Only used when HA is on.
        DEPLOYER_TIER_STATELESS_REPLICAS: zod.coerce
            .number()
            .int()
            .min(1)
            .default(2),
        // bff, fleet, runtime. Only used when HA is on AND sseFanout is redis.
        DEPLOYER_TIER_STATEFUL_REPLICAS: zod.coerce
            .number()
            .int()
            .min(1)
            .default(2),
        // `local`: one replica of each SSE app (default). `redis`: the operator
        // states the shared pub/sub fan-out is wired; only then are they scaled.
        DEPLOYER_SSE_FANOUT: zod.enum(['local', 'redis']).default('local'),
        // The shared limiter's Redis. Prefer the explicit key; REDIS_URL is the
        // conventional fallback the tier provisioner forwards.
        DEPLOYER_RATE_LIMIT_REDIS_URL: emptyableString().optional(),
        REDIS_URL: emptyableString().optional(),
        // `local` keeps the process-local limiter. `redis` makes `rateLimit()`
        // build a RedisSlidingWindowStore and report `redis-degraded` when Redis
        // is unreachable (never fail-open).
        RATE_LIMIT_STORE: zod.enum(['local', 'redis']).default('local'),
        // The BFF's internal port: both the task's APP_PORT/API_PORT and the
        // address setup points the ingress at.
        SETUP_API_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(3005),
        // The shared SQLite volume a scheduled tier task mounts, so it reads the
        // `node_config` row setup wrote.
        NODE_LOCAL_DB_VOLUME: zod
            .string()
            .min(1)
            .default('api_local_db_data_prod'),
        // API container name/alias on the PLATFORM network that Traefik
        // routes api.<prefix>deployer.localhost to. Compose passes its own
        // container name (e.g. `api-dev`); when unset the supervisor resolves
        // it from the container id (docker embedded DNS) or falls back to the
        // host gateway.
        DEPLOYER_API_TARGET: emptyableString().optional(),
        // The public API's URL, when the process that BUILDS the ingress configuration is not the API itself.
        //
        // The split architecture serves the lanes' dynamic config from the fleet while the public API is the BFF, so
        // `apiBackend()` cannot assume "this container". Set it to `http://bff:3007` (or the deployment's equivalent);
        // it also lets a process with no engine socket serve the configuration, because nothing has to be inspected.
        DEPLOYER_API_URL: emptyableString().optional(),
        // Image for the API-supervised platform Traefik ingress container.
        //
        // MUST BE >= v3.6. Traefik <= 3.5 does not negotiate the Docker Engine
        // API version — its docker provider hardcodes API 1.24, which Docker
        // Engine >= 25 rejects ("client version 1.24 is too old. Minimum
        // supported API version is 1.40"). The provider then retries forever
        // and never reads a single container label, silently disabling
        // label-based routing.
        //
        // Verified against this engine: v3.3/v3.4/v3.5 -> persistent provider
        // errors, v3.6 -> none. There is NO flag or env workaround
        // (`--providers.docker.apiVersion` does not exist in Traefik v3 and the
        // `DOCKER_API_VERSION` env var is ignored), so the image is the fix.
        DEPLOYER_TRAEFIK_IMAGE: zod.string().min(1).default('traefik:v3.6.10'),
        // Host port every node DOOR binds (the local lane on loopback, the private
        // lane on the mesh address). Seeds `entryPort` in the `ingress.lanes` mesh
        // setting the first time the lanes are written; after that the setting is
        // the only source (the UI changes it there).
        DEPLOYER_TRAEFIK_HTTP_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(80),

        // ─── INGRESS LANES & THE MESH ─────────────────────────────────────
        //
        // There is deliberately NO env key for HOW the stack is reached. The lanes
        // (local always on; private mesh; one public provider) are an operator
        // decision stored in the `ingress.lanes` setting of the MESH ROSTER —
        // replicated by every node's mesh agent, so it survives the API being
        // rescheduled and is readable on every node. The tunnel credential lives
        // beside it (`ingress.tunnel`). See `docs/edge-mesh-architecture.md`.
        //
        // ONE SOCKET, ONE AGENT: `NODE_AGENT_SOCKET` is what the mesh services dial for their relay link and what the
        // API dials for the node door (status, settings, labels, tokens). It is the deployment's mount point.
        //
        // Control socket of THIS node's mesh agent, as mounted into the API task
        // (the agent's run volume). Defaults to the agent's own path.
        NODE_AGENT_SOCKET: zod.string().optional(),
        //
        // The mesh agent (`@deployer/svc-node-agent`) — the only agent there is. The API and setup run this container;
        // it answers on its node door, reached through `NODE_AGENT_SOCKET` above.
        //
        // The default is the local build tag: a release MUST set the release tag/digest, and production refuses a floating
        // one (`productionImageProblems`, NET-045). Development is the only place `:dev` is the answer.
        NODE_AGENT_IMAGE: zod.string().default('deployer-svc-node-agent:dev'),
        /**
         * Development-only (default false): allow a floating image tag (`:dev`, `:latest`, `nginx:alpine`) for the agent
         * and the doors. Production refuses it, and refuses this switch itself, so it cannot weaken a release.
         */
        NODE_AGENT_ALLOW_FLOATING_IMAGES: booleanEnv().default(false),
        // Opt-in (default false): the swarm runs the agent as a GLOBAL service (one task per node) instead of the host
        // container setup/the API create. MUTUALLY EXCLUSIVE — both would own the run volume's socket and the host's
        // `deployer-mesh` interface. The default is the container: the agent must exist BEFORE Swarm, which advertises
        // the address it creates. See `docs/architecture/node-agent-service.md`.
        // Swarm owns the agent by default; a compose (managed) stack opts OUT with `false` and its launcher creates the host
        // container instead.
        NODE_AGENT_SWARM_MODE: booleanEnv({ empty: true }).default(true),
        // The agent's NODE DOOR, as mounted into the deployment. Its container binds `/run/deployer-node/agent.sock` by
        // default, which is also this default — so a deployment that mounts the run volume names nothing.
        //
        // Image of the per-node doors (nginx) the mesh agent runs in front of
        // Traefik's local and private entrypoints. Pinned by version: `nginx:alpine`
        // is a movable label that a rebuild changes under a running platform.
        DEPLOYER_DOOR_IMAGE: zod.string().min(1).default(PINNED_DOOR_IMAGE),
        //
        // Connector replicas for the `tunnel` public lane. Cloudflare allows UP TO
        // 25 connectors on ONE tunnel and load-balances across them, so high
        // availability comes from replicas rather than from extra tunnels — which
        // keeps the Cloudflare side fixed no matter how many nodes the fleet grows
        // to. The spec caps them at one per node (`placementMaxReplicasPerNode`).
        // Image for the connector. Pinned like every other platform image so an
        // unattended `latest` cannot change the edge under a running platform.
        DEPLOYER_CLOUDFLARED_IMAGE: zod
            .string()
            .min(1)
            .default('cloudflare/cloudflared:2025.10.0'),

        // ─── Platform Redis (API-supervised, D-5) ─────────────────────────
        // Redis is supervised BY THE API (RedisSupervisorService) like
        // traefik/local-db — NOT a compose service. It runs headless on the
        // platform network as `deployer-redis:6379`; the typed connection URL
        // is computed by RedisSupervisorService.getConnectionUrl().
        DEPLOYER_REDIS_IMAGE: zod.string().min(1).default('redis:7-alpine'),
        // Optional auth — sets `--requirepass` on the supervised container.
        DEPLOYER_REDIS_PASSWORD: zod.string().optional(),

        // ─── Compose-managed platform services ───────────────────────────
        // Flat env convention (single source of truth for the container env):
        //   MANAGED_<SERVICE>_ENABLED=true
        //   MANAGED_<SERVICE>_<CONFIG_PATH_KEY>=value      e.g. MANAGED_GLOBAL_DB_URL
        // The nested `managedServicesSchema` below SPLITS these flat variables
        // back into `managed[serviceName].configPathKey` / `.enabled` so code
        // reads `managed.globalDb.url`, `managed.redis.enabled`, … — the zod
        // check is the split point (validating the nested shape at runtime).
        //
        // Managed service = the deployment owns the service (Docker Compose or
        // an operator). When MANAGED_<SERVICE>_ENABLED=true the matching
        // supervisor SKIPS registration → the API neither spawns nor
        // supervises it, and consumers use the MANAGED_<SERVICE>_* endpoint.
        // When false (default) the API supervises the service itself.
        MANAGED_GLOBAL_DB_ENABLED: booleanEnv().default(false),
        MANAGED_GLOBAL_DB_URL: zod.string().optional(),
        MANAGED_GLOBAL_DB_HOST: zod.string().optional().default('global-db'),
        MANAGED_GLOBAL_DB_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(5432),
        MANAGED_GLOBAL_DB_USER: zod.string().optional().default('deployer'),
        /** No default: a known password is not a password. Compose supplies a dev value; production must set one. */
        MANAGED_GLOBAL_DB_PASSWORD: zod.string().optional(),
        MANAGED_GLOBAL_DB_NAME: zod.string().optional().default('deployer'),
        MANAGED_GLOBAL_DB_IMAGE: zod
            .string()
            .min(1)
            .default('postgres:16-alpine'),

        // ─── Platform database self-backup ──────────────────────────────
        // The runtime dumps the global Postgres with a one-shot
        // `postgres:16-alpine` container and stores the custom-format archive in
        // the dedicated `deployer-db-backups` Docker volume.
        //
        // The connection is the SAME one the pool uses: `MANAGED_GLOBAL_DB_*`
        // when the deployment owns the database, otherwise the node config's
        // `database_url`. `MANAGED_GLOBAL_DB_PASSWORD` is passed to the dump
        // container as an environment variable, never on its command line.
        //
        // The network must be one the platform database is reachable on and that
        // a standalone container may join: `deployer-platform` for compose,
        // `deployer-platform-overlay` for an attachable swarm overlay.
        PLATFORM_DB_BACKUP_NETWORK: zod
            .string()
            .min(1)
            .default('deployer-platform'),
        /** How many completed backups automatic retention keeps. Minimum 1. */
        PLATFORM_DB_BACKUP_KEEP: zod.coerce
            .number()
            .int()
            .min(1)
            .max(100)
            .default(7),
        /** Automatic backup cadence in seconds; 0 (the default) disables it. */
        PLATFORM_DB_BACKUP_INTERVAL_SECONDS: zod.coerce
            .number()
            .int()
            .min(0)
            .max(31_536_000)
            .default(0),
        /** Drill each scheduled backup into a scratch database after it completes. */
        PLATFORM_DB_BACKUP_DRILL_AFTER: booleanEnv().optional(),

        // ─── Service volume backups ─────────────────────────────────────
        // After a successful named-volume backup the runtime keeps the newest
        // completed archives for that service volume and prunes the rest. The
        // newest completed backup is never pruned, even when this is lower.
        VOLUME_BACKUP_KEEP: zod.coerce
            .number()
            .int()
            .min(1)
            .max(100)
            .default(7),

        // ─── Off-host backup destination (S3-compatible) ─────────────────
        // Optional and env-first: no secret is ever stored in the database. When
        // NONE of these are set, backups stay local. When SOME are set, the runtime
        // reports an explicit misconfiguration (naming the missing variables) and
        // keeps local backups working — it never half-uploads.
        //
        // This is an S3-COMPATIBLE endpoint, not an AWS-only one: `ENDPOINT` is
        // required so MinIO/R2/B2 are first-class. Use `FORCE_PATH_STYLE=true` for
        // MinIO and most non-AWS implementations.
        BACKUP_S3_ENDPOINT: emptyableString().optional(),
        BACKUP_S3_REGION: emptyableString().optional(),
        BACKUP_S3_BUCKET: emptyableString().optional(),
        BACKUP_S3_ACCESS_KEY_ID: emptyableString().optional(),
        BACKUP_S3_SECRET_ACCESS_KEY: emptyableString().optional(),
        BACKUP_S3_SESSION_TOKEN: emptyableString().optional(),
        /** Key prefix without a leading slash; defaults to `deployer-backups`. */
        BACKUP_S3_PREFIX: emptyableString().optional(),
        /** Virtual-host addressing is the default; path-style is required by MinIO et al. */
        BACKUP_S3_FORCE_PATH_STYLE: booleanEnv().optional(),

        // ─── Secondary backup destination (independent replica) ─────────
        // Optional. Every variable is independent of the primary block: an empty
        // secondary means "not configured" and leaves primary-only behaviour
        // unchanged. A partial/invalid secondary is reported as a named
        // misconfiguration and never disables the primary.
        BACKUP_S3_SECONDARY_ENDPOINT: emptyableString().optional(),
        BACKUP_S3_SECONDARY_REGION: emptyableString().optional(),
        BACKUP_S3_SECONDARY_BUCKET: emptyableString().optional(),
        BACKUP_S3_SECONDARY_ACCESS_KEY_ID: emptyableString().optional(),
        BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY: emptyableString().optional(),
        BACKUP_S3_SECONDARY_SESSION_TOKEN: emptyableString().optional(),
        /** Defaults to `deployer-backups`; use a distinct prefix in a shared bucket. */
        BACKUP_S3_SECONDARY_PREFIX: emptyableString().optional(),
        BACKUP_S3_SECONDARY_FORCE_PATH_STYLE: booleanEnv().optional(),

        // ─── Backup encryption at rest ───────────────────────────────────
        // Explicit AES-256-GCM for every archive before it is written to the local
        // backup volume or uploaded. Two mutually exclusive ways to supply the key:
        //
        //   BACKUP_ENCRYPTION_KEY        a raw 32-byte key, 64 hex chars or base64
        //   BACKUP_ENCRYPTION_KDF_SECRET a passphrase (>= 32 chars) derived with
        //                                HKDF-SHA256 into the same 32-byte key
        //
        // Neither set is the valid "local backups, unencrypted" state. SOME set but
        // invalid (short secret, bad key length, both sources) is a named
        // misconfiguration: backups refuse rather than silently write plaintext.
        //
        // A keyring may be supplied instead:
        //   BACKUP_ENCRYPTION_KEYS=v1:<key>,v2:<key>
        //   BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION=2
        // New archives use the active version; older versions stay decryptable.
        // The keyring and the single-key form are mutually exclusive.
        BACKUP_ENCRYPTION_KEY: emptyableString().optional(),
        BACKUP_ENCRYPTION_KDF_SECRET: emptyableString().optional(),
        BACKUP_ENCRYPTION_KEYS: emptyableString().optional(),
        BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION: emptyableString().optional(),

        // The global DB pool size is a per-process CONSTANT (POOL_SIZING in
        // global-database.module.ts): `max` multiplies across the fleet, so it
        // is a capacity budget, not a tunable each process may set for itself.

        MANAGED_REDIS_ENABLED: booleanEnv().default(false),
        MANAGED_REDIS_URL: zod.string().optional(),
        MANAGED_REDIS_HOST: zod.string().optional().default('redis'),
        MANAGED_REDIS_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(6379),
        MANAGED_REDIS_PASSWORD: zod.string().optional(),

        MANAGED_LOCAL_DB_ENABLED: booleanEnv().default(false),
        MANAGED_LOCAL_DB_PATH: zod.string().optional(),

        // ─── Traefik (API ingress) — externally managed ──────────────────
        // When MANAGED_TRAEFIK_ENABLED=true the deployment (compose/operator)
        // owns the Traefik ingress — the TraefikSupervisor skips spawning and
        // all consumers use MANAGED_TRAEFIK_* to reach it.
        MANAGED_TRAEFIK_ENABLED: booleanEnv().default(false),
        MANAGED_TRAEFIK_HOST: zod.string().optional().default('traefik'),
        // >= v3.6 required — see DEPLOYER_TRAEFIK_IMAGE. A 3.5-or-older ingress
        // cannot read container labels on Docker Engine >= 25, so label-based
        // routing silently stops working.
        MANAGED_TRAEFIK_IMAGE: zod.string().min(1).default('traefik:v3.6.10'),
        MANAGED_TRAEFIK_HTTP_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(80),

        // ─── Swarm (SDK cluster orchestration) ──────────────────────────
        // The platform converges the local engine into Swarm mode AFTER setup
        // decides how this node enters the cluster (SwarmParticipationService →
        // SwarmClusterService.ensureCluster/join, all via the dockerode SDK —
        // no CLI).
        //
        // Swarm is NOT optional: the deployer always runs its supervised
        // workloads on Swarm. Before setup completes there is simply nothing to
        // converge yet, so supervisors run as plain containers (Traefik keeps
        // serving *.deployer.localhost) until the wizard decides HOW this node
        // joins — create a cluster or join an existing one.
        //
        // LAYERING: Swarm schedules the WORKLOAD Deployer owns — user
        // deployments / projects / services (runners/swarm creates per-project
        // overlay networks + services) — AND Deployer's own platform infra
        // (ingress Traefik, DB, Redis, direct-port proxy) via the topologies
        // in docker-supervisor-runtime.
        //
        // How this node enters the cluster is decided at SETUP and persisted in
        // `node_config.swarmConfig` — the wizard always writes it (local → create,
        // remote → join), so there is no env default to fall back to. What lives
        // here is the ADDRESS this node advertises, which `docker swarm init`
        // needs before any participation row exists.
        //
        // There is no advertise-address key: Swarm advertises, listens and
        // carries its data path on this node's MESH address, which the mesh agent
        // derives from the node's own WireGuard key. That is what keeps
        // 2377/7946/4789 off every public interface (docs/edge-mesh-architecture.md).
        // The quorum cap is a protocol constant now (DEFAULT_SWARM_QUORUM_MAX in
        // @deployer/swarm). Election cadence and heartbeat windows are gone with the
        // platform's fake master election (CLUSTER-014): Docker Swarm's Raft leader is
        // the only leader, and the cluster view reads it from the engine.

        // ─── Database service primitive (scaled Postgres instances) ──────
        // A "database service" is a scaled set of managed Postgres instances
        // (one per replica) reachable in the private overlay + shared network
        // by alias, so drizzle-gateway (and other services) can connect to
        // each by name. MANAGED_DATABASE_ENABLED=true → the deployment owns
        // them (compose) and DatabaseServiceSupervisor skips. The instance
        // list is generated from MANAGED_DATABASE_INSTANCES (comma-separated
        // names) with one container per name.
        MANAGED_DATABASE_ENABLED: booleanEnv().default(false),
        // Comma-separated instance names, e.g. "db-a,db-b" → containers
        // "deployer-database-db-a", "deployer-database-db-b".
        MANAGED_DATABASE_INSTANCES: zod.string().optional(),
        MANAGED_DATABASE_URL: zod.string().optional(),
        MANAGED_DATABASE_HOST: zod.string().optional().default('database'),
        MANAGED_DATABASE_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .default(5432),
        MANAGED_DATABASE_USER: zod.string().optional().default('deployer'),
        /** No default: a known password is not a password (SEC-020). Compose supplies a dev value; production must set one. */
        MANAGED_DATABASE_PASSWORD: zod.string().optional(),
        MANAGED_DATABASE_NAME: zod.string().optional().default('deployer'),
        MANAGED_DATABASE_IMAGE: zod
            .string()
            .min(1)
            .default('postgres:16-alpine'),
        // Base for per-instance data volumes (volume = <base>-<instance>).
        MANAGED_DATABASE_DATA_VOLUME_BASE: zod
            .string()
            .optional()
            .default('deployer-database-data'),

        // Mount point of the file provider's config volume. The backup
        // directory is derived (`<base>/backups`), not a second variable.
        TRAEFIK_CONFIG_BASE_PATH: zod
            .string()
            .optional()
            .default('/app/traefik-configs'),
        TRAEFIK_CONFIG_VOLUME: zod
            .string()
            .min(1)
            .default('deployer-traefik-config'),

        // Database seeding & bootstrap
        // Using .default() which reads from process.env via expandVariables
        DISABLE_AUTO_SCAN: booleanEnv().default(false),
        // ADMIN_BOOTSTRAP — canonical switch for the post-migration admin
        // bootstrap (defaults to `auto`, resolved by ProvisioningPolicy):
        //   auto  → mode-based default (compose/explicit-provided DB ⇒ always;
        //           managed/manual wizard ⇒ when_empty)
        //   true  → ensure the default admin on every ready boot
        //   false → never auto-create the admin (wizard/manual only)
        ADMIN_BOOTSTRAP: zod.enum(['auto', 'true', 'false']).default('auto'),

        // Deployment worker concurrency, scanner image and idle timeout are
        // constants where they are used: none of them is install-specific, and
        // one process raising its own ceiling is how the host is exhausted.

        // Mesh / distributed runtime
        MESH_NODE_ID: zod.string().optional(),
        MESH_BOOTSTRAP_PEERS: zod.string().optional(),
        // Mesh tuning (sync cadence, peer limits, trust thresholds, replay
        // window) lives in `node_mesh_config`, seeded by
        // SystemMeshConfigService. The env keys that used to shadow it had no
        // reader and were deleted: they were a second, silent place to set a
        // value that never took effect.

        // ─── Billing (B08) ─────────────────────────────────────────────────
        // Optional: an install with no billing runs manual-only. Stripe calls use
        // `fetch` + `node:crypto`, so a missing key just reports `configured: false`.
        STRIPE_SECRET_KEY: emptyableString().optional(),
        STRIPE_WEBHOOK_SECRET: emptyableString().optional(),
        STRIPE_API_BASE: zod.url().optional(),
        BILLING_INVOICE_DUE_DAYS: zod.coerce
            .number()
            .int()
            .positive()
            .optional(),
        BILLING_DUNNING_MAX_ATTEMPTS: zod.coerce
            .number()
            .int()
            .positive()
            .optional(),

        // Shared
        ...sharedEnvVars,
    })
    .superRefine((env, ctx) => {
        // Fail CLOSED at boot: a process that cannot verify a session must not start and serve anonymous requests.
        if (env.AUTH_PROVIDER === 'remote') {
            if (env.AUTH_SERVICE_URL === undefined) {
                ctx.addIssue({
                    code: 'custom',
                    message:
                        'AUTH_PROVIDER=remote requires AUTH_SERVICE_URL (identity’s base URL, e.g. http://svc-identity:3102)',
                })
            } else if (env.DB_SERVICE === 'identity') {
                ctx.addIssue({
                    code: 'custom',
                    message:
                        'DB_SERVICE=identity keeps local auth: identity is the auth authority. Set AUTH_PROVIDER=local (or unset it) for identity.',
                })
            }
        } else if (
            env.DB_SERVICE !== undefined &&
            env.DB_SERVICE !== 'identity'
        ) {
            ctx.addIssue({
                code: 'custom',
                message: `DB_SERVICE=${env.DB_SERVICE}: this process's own database has no auth tables. Set AUTH_PROVIDER=remote and AUTH_SERVICE_URL.`,
            })
        }
        // Production refuses dev compose defaults, placeholders, and short secrets
        // without echoing the value (DL-120).
        for (const problem of productionSecretProblems(env)) {
            ctx.addIssue({
                code: 'custom',
                path: [problem.key],
                message: problem.message,
            })
        }
    })

// ============================================================================
// Managed Services — nested split of the flat MANAGED_<SERVICE>_<KEY> env vars
// ============================================================================
//
// The container env is FLAT (MANAGED_GLOBAL_DB_ENABLED, MANAGED_GLOBAL_DB_URL,
// …). For ergonomic, typed access the flat variables are SPLIT back into a
// nested shape validated by `managedServicesSchema`:
//
//   managedServicesSchema.shape.globalDb.enabled   // boolean (MANAGED_GLOBAL_DB_ENABLED)
//   managedServicesSchema.shape.globalDb.url       // string (MANAGED_GLOBAL_DB_URL)
//   managedServicesSchema.shape.redis.enabled      // boolean (MANAGED_REDIS_ENABLED)
//   managedServicesSchema.shape.tailscale.authKey  // string (MANAGED_TAILSCALE_AUTHKEY)
//
// `splitManagedEnv(env)` maps the flat record onto the nested schema — it is
// THE split point: consumers pass `env.get("managed")`-style flat objects and
// get back `managed[serviceName].configPathKey` / `.enabled`.
export const managedGlobalDbSchema = zod.object({
    enabled: booleanEnv().default(false),
    url: zod.string().optional(),
    host: zod.string().optional().default('global-db'),
    port: zod.coerce.number().int().min(1).max(65535).default(5432),
    user: zod.string().optional().default('deployer'),
    /** No default: a known password is not a password (SEC-020). */
    password: zod.string().optional(),
    name: zod.string().optional().default('deployer'),
    image: zod.string().min(1).default('postgres:16-alpine'),
})
export type ManagedGlobalDbEnv = zod.infer<typeof managedGlobalDbSchema>

export const managedRedisSchema = zod.object({
    enabled: booleanEnv().default(false),
    url: zod.string().optional(),
    host: zod.string().optional().default('redis'),
    port: zod.coerce.number().int().min(1).max(65535).default(6379),
    password: zod.string().optional(),
})
export type ManagedRedisEnv = zod.infer<typeof managedRedisSchema>

export const managedLocalDbSchema = zod.object({
    enabled: booleanEnv().default(false),
    path: zod.string().optional(),
})
export type ManagedLocalDbEnv = zod.infer<typeof managedLocalDbSchema>

export const managedTraefikSchema = zod.object({
    enabled: booleanEnv().default(false),
    host: zod.string().optional().default('traefik'),
    // >= v3.6 required — see DEPLOYER_TRAEFIK_IMAGE.
    image: zod.string().min(1).default('traefik:v3.6.10'),
    httpPort: zod.coerce.number().int().min(1).max(65535).default(80),
})
export type ManagedTraefikEnv = zod.infer<typeof managedTraefikSchema>

export const managedDatabaseSchema = zod.object({
    enabled: booleanEnv().default(false),
    instances: zod.string().optional(),
    url: zod.string().optional(),
    host: zod.string().optional().default('database'),
    port: zod.coerce.number().int().min(1).max(65535).default(5432),
    user: zod.string().optional().default('deployer'),
    /** No default: a known password is not a password (SEC-020). */
    password: zod.string().optional(),
    name: zod.string().optional().default('deployer'),
    image: zod.string().min(1).default('postgres:16-alpine'),
    dataVolumeBase: zod.string().optional().default('deployer-database-data'),
})
export type ManagedDatabaseEnv = zod.infer<typeof managedDatabaseSchema>

export const managedServicesSchema = zod.object({
    globalDb: managedGlobalDbSchema,
    redis: managedRedisSchema,
    localDb: managedLocalDbSchema,
    traefik: managedTraefikSchema,
    database: managedDatabaseSchema,
})
export type ManagedServicesEnv = zod.infer<typeof managedServicesSchema>

/**
 * Build the connection URL for a compose/operator-managed global Postgres.
 * An explicit `MANAGED_GLOBAL_DB_URL` wins; otherwise the parts
 * (HOST/PORT/USER/PASSWORD/NAME) are assembled with the schema defaults.
 * Shared by the dev bootstrap (SetupDevService) and the shared pool factory
 * (GlobalDatabaseModule) so the URL is derived in exactly ONE place.
 */
export function resolveManagedGlobalDbUrl(managed: ManagedGlobalDbEnv): string {
    const explicit = managed.url
    if (explicit !== undefined && explicit !== '') return explicit
    const host = managed.host
    const port = managed.port
    const user = managed.user
    // SEC-020: no default password. A deployment that supervises its own database must choose one
    // (`MANAGED_GLOBAL_DB_PASSWORD`, or `MANAGED_GLOBAL_DB_PASSWORD_FILE` for a Docker secret).
    if (managed.password === undefined || managed.password === '') {
        throw new Error(
            'MANAGED_GLOBAL_DB_PASSWORD is required to build the database URL (or set MANAGED_GLOBAL_DB_URL, or MANAGED_GLOBAL_DB_PASSWORD_FILE for a Docker secret)'
        )
    }
    const password = managed.password
    const database = managed.name
    return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${String(port)}/${database}`
}

/** Service name keys accepted by the managed-env split. */
export type ManagedServiceName = keyof ManagedServicesEnv

/** Flat→nested mapper for one managed service (key ⇒ flat env suffix). */
const MANAGED_SERVICE_FLAT_KEYS: Record<
    ManagedServiceName,
    Record<string, string>
> = {
    globalDb: {
        enabled: 'MANAGED_GLOBAL_DB_ENABLED',
        url: 'MANAGED_GLOBAL_DB_URL',
        host: 'MANAGED_GLOBAL_DB_HOST',
        port: 'MANAGED_GLOBAL_DB_PORT',
        user: 'MANAGED_GLOBAL_DB_USER',
        password: 'MANAGED_GLOBAL_DB_PASSWORD',
        name: 'MANAGED_GLOBAL_DB_NAME',
        image: 'MANAGED_GLOBAL_DB_IMAGE',
    },
    redis: {
        enabled: 'MANAGED_REDIS_ENABLED',
        url: 'MANAGED_REDIS_URL',
        host: 'MANAGED_REDIS_HOST',
        port: 'MANAGED_REDIS_PORT',
        password: 'MANAGED_REDIS_PASSWORD',
    },
    localDb: {
        enabled: 'MANAGED_LOCAL_DB_ENABLED',
        path: 'MANAGED_LOCAL_DB_PATH',
    },
    traefik: {
        enabled: 'MANAGED_TRAEFIK_ENABLED',
        host: 'MANAGED_TRAEFIK_HOST',
        image: 'MANAGED_TRAEFIK_IMAGE',
        httpPort: 'MANAGED_TRAEFIK_HTTP_PORT',
    },
    database: {
        enabled: 'MANAGED_DATABASE_ENABLED',
        instances: 'MANAGED_DATABASE_INSTANCES',
        url: 'MANAGED_DATABASE_URL',
        host: 'MANAGED_DATABASE_HOST',
        port: 'MANAGED_DATABASE_PORT',
        user: 'MANAGED_DATABASE_USER',
        password: 'MANAGED_DATABASE_PASSWORD',
        name: 'MANAGED_DATABASE_NAME',
        image: 'MANAGED_DATABASE_IMAGE',
        dataVolumeBase: 'MANAGED_DATABASE_DATA_VOLUME_BASE',
    },
}

/** Flat env source — either a parsed record or an EnvService-like getter. */
export type ManagedEnvSource =
    Record<string, unknown> | { get(key: string): unknown }

/** Read one flat key from the source (getter or plain record). */
const readFlat = (source: ManagedEnvSource, key: string): unknown =>
    typeof (source as { get?: unknown }).get === 'function'
        ? (source as { get(key: string): unknown }).get(key)
        : (source as Record<string, unknown>)[key]

/**
 * Split the flat `MANAGED_<SERVICE>_<KEY>` env into the nested
 * `managed[serviceName].enabled` / `.configPathKey` shape.
 *
 * @param source   the env source — an EnvService-like `{ get(key) }` (typical:
 *                 pass the API's `EnvService`) or a plain flat record.
 *                 Missing keys → skipped (the nested schema's `.default()`
 *                 fills the rest).
 */
export function splitManagedEnv(source: ManagedEnvSource): ManagedServicesEnv {
    const read = (
        service: ManagedServiceName,
        key: string,
        fallback = ''
    ): unknown =>
        readFlat(source, MANAGED_SERVICE_FLAT_KEYS[service][key] ?? fallback)

    return managedServicesSchema.parse({
        globalDb: {
            enabled: read('globalDb', 'enabled'),
            url: read('globalDb', 'url'),
            host: read('globalDb', 'host'),
            port: read('globalDb', 'port'),
            user: read('globalDb', 'user'),
            password: read('globalDb', 'password'),
            name: read('globalDb', 'name'),
            image: read('globalDb', 'image'),
        },
        redis: {
            enabled: read('redis', 'enabled'),
            url: read('redis', 'url'),
            host: read('redis', 'host'),
            port: read('redis', 'port'),
            password: read('redis', 'password'),
        },
        localDb: {
            enabled: read('localDb', 'enabled'),
            path: read('localDb', 'path'),
        },
        traefik: {
            enabled: read('traefik', 'enabled'),
            host: read('traefik', 'host'),
            image: read('traefik', 'image'),
            httpPort: read('traefik', 'httpPort'),
        },
        database: {
            enabled: read('database', 'enabled'),
            instances: read('database', 'instances'),
            url: read('database', 'url'),
            host: read('database', 'host'),
            port: read('database', 'port'),
            user: read('database', 'user'),
            password: read('database', 'password'),
            name: read('database', 'name'),
            image: read('database', 'image'),
            dataVolumeBase: read('database', 'dataVolumeBase'),
        },
    })
}

/**
 * Web App (Next.js) Environment Variables
 * Used by apps/web
 */
export const webEnvSchema = zod.object({
    // React Scan Configuration
    REACT_SCAN_GIT_COMMIT_HASH: zod.string().optional(),
    REACT_SCAN_GIT_BRANCH: zod.string().optional(),
    REACT_SCAN_TOKEN: zod.string().optional(),

    API_URL: guardedUrl('API_URL', LOCAL_API_FALLBACK),

    // ─── App-instance identity (api-centric deployment) ───
    // Managed mode: the API provisions this token into the container env.
    APP_INSTANCE_TOKEN: zod.string().min(1).optional(),
    // BYO mode: credentials of ANY account on the target API, used once
    // at boot to register this web instance and mint its own token.
    // `emptyableString` tolerates compose's `${VAR:-}` which yields "".
    DEPLOYER_INSTANCE_LABEL: emptyableString(),
    DEPLOYER_INSTANCE_EMAIL: emptyableString(3),
    DEPLOYER_INSTANCE_PASSWORD: emptyableString(),
    // Override the server-side token persistence path.
    APP_INSTANCE_TOKEN_PATH: emptyableString(),

    // Public API Configuration
    NEXT_PUBLIC_API_URL: guardedUrl('NEXT_PUBLIC_API_URL', LOCAL_API_FALLBACK),
    NEXT_PUBLIC_API_PORT: zod.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .optional(),
    NEXT_PUBLIC_APP_PORT: zod.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .optional(),

    // Authentication: the web app holds no secret. It asks the API for the session (SEC-100).
    AUTH_BASE_DOMAIN: zod.string().optional(),
    DEV_AUTH_KEY: zod.string().optional(),
    NEXT_PUBLIC_SHOW_AUTH_LOGS: zod.coerce.boolean().optional().default(false),

    // Debug configuration - supports advanced patterns:
    // - "middleware/auth" (exact match)
    // - "middleware/*" (direct children only)
    // - "middleware/**" (all nested children)
    // - "middleware/{auth,router,cors}/*" (multiple sub-scopes)
    // - "*" (everything)
    // - "middleware/*,auth/test,api/{users,posts}/**" (multiple patterns)
    NEXT_PUBLIC_DEBUG: zod
        .string()
        .optional()
        .default('')
        .transform(parseDebugScopes),

    // Context-aware debug filter used by browser/server web loggers.
    NEXT_PUBLIC_APP_DEBUG_CONTEXT_FILTER: zod.string().optional().default(''),

    // Optional docs site config; when set, used to render a Docs link in the navbar
    NEXT_PUBLIC_DOC_URL: zod
        .url()
        .optional()
        .transform((url) => (url ? trimTrailingSlash(url) : url)),
    NEXT_PUBLIC_DOC_PORT: zod.coerce.number().optional(),

    // Development Tools
    REACT_SCAN: zod.coerce.boolean().optional().default(false),
    MILLION_LINT: zod.coerce.boolean().optional().default(false),

    ...sharedEnvVars,
})

/**
 * Doc App (Fumadocs) Environment Variables
 * Used by apps/doc
 */
export const docEnvSchema = zod.object({
    // Shared
    NODE_ENV: sharedEnvVars.NODE_ENV,
})

// ============================================================================
// Combined Schema for All Apps
// ============================================================================

/**
 * Combined schema that validates all apps' environment variables
 */
export const allEnvSchema = zod.object({
    api: apiEnvSchema,
    web: webEnvSchema,
    doc: docEnvSchema,
})

// ============================================================================
// Type Exports
// ============================================================================

export type ApiEnv = zod.infer<typeof apiEnvSchema>
export type WebEnv = zod.infer<typeof webEnvSchema>
export type DocEnv = zod.infer<typeof docEnvSchema>
export type AllEnv = zod.infer<typeof allEnvSchema>

// ============================================================================
// Re-export Everything
// ============================================================================

export { trimTrailingSlash, guardedUrl, parseDebugScopes } from './utils'
export * from './constants'
export * from './services'
export * from './validate'
export * from './node-id'
export * from './pinned-image'
export * from './service-database'

/**
 * Resolve the Redis URL from the service topology.
 *
 * Compose-managed: `MANAGED_REDIS_URL` wins, otherwise host/port/password are
 * assembled. Supervised: the platform's own service name (`deployer-redis`,
 * prefixed for a tenant) on the internal port.
 *
 * The URL is derived, not configured: `DEPLOYER_REDIS_URL` was a second place
 * to state the same endpoint and drifted from the supervisor that owned it.
 */
export function resolveRedisUrl(source: ManagedEnvSource): string {
    const managed = splitManagedEnv(source).redis
    if (managed.enabled) {
        if (managed.url !== undefined && managed.url !== '') return managed.url
        const auth = managed.password
            ? `${encodeURIComponent(managed.password)}@`
            : ''
        return `redis://${auth}${managed.host}:${String(managed.port)}`
    }

    const prefix = readFlat(source, 'DEPLOYER_PREFIX')
    const service =
        typeof prefix === 'string' && prefix !== ''
            ? `deployer-redis-${prefix}`
            : 'deployer-redis'
    const password = readFlat(source, 'DEPLOYER_REDIS_PASSWORD')
    const auth =
        typeof password === 'string' && password !== ''
            ? `${encodeURIComponent(password)}@`
            : ''
    return `redis://${auth}${service}:6379`
}
