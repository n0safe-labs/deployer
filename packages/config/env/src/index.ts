import zod from 'zod/v4'
import {
    guardedUrl,
    parseDebugScopes,
    trimTrailingSlash,
} from '@deployer/env/utils'
import {
    LOCAL_APP_FALLBACK,
    LOCAL_API_FALLBACK,
    DEFAULT_API_PORT,
} from '@deployer/env/constants'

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
}

type BooleanEnvPrimitiveToken = string | number | boolean

const DEFAULT_BOOLEAN_ENV_OPTIONS: Required<BooleanEnvOptions> = {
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

/**
 * Optional string that also tolerates an EMPTY string (compose passes
 * `${VAR:-}` which yields ""). Empty/absent → undefined (the supervisor
 * falls back to its default resolution).
 */
const emptyableString = (minLength = 1) =>
    zod.preprocess(
        (value) =>
            value === undefined || value === ''
                ? undefined
                : String(value).trim(),
        zod.string().min(minLength).optional()
    )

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
        // Database — NOT read from env at runtime. The database URL is resolved
        // by the Phase 0 setup sub-app which reads SETUP_AUTO_DATABASE_URL (or
        // legacy SETUP_DATABASE_URL) if set, otherwise auto-provisions Postgres
        // via Docker. The resolved URL is persisted to the local SQLite
        // node_config table and read from there at runtime.
        // See SetupDevService for details.
        //
        // Structured DB env vars — used by Phase 0 setup when SETUP_AUTO=true.
        // In production these are not needed (URL resolved via setup sub-app).
        //
        // SETUP_AUTO_DATABASE_URL is the preferred explicit database for
        // SETUP_AUTO=true (probed — unreachable URL fails boot hard).
        // SETUP_DATABASE_URL is kept as a backwards-compatible alias.
        SETUP_AUTO_DATABASE_URL: zod.string().optional(),
        SETUP_DATABASE_URL: zod.string().min(1).optional(),
        SETUP_AUTO: booleanEnv().default(false),
        DB_HOST: zod.string().optional(),
        DB_PORT: zod.string().optional(),
        DB_USER: zod.string().optional(),
        DB_PASSWORD: zod.string().optional(),
        DB_DATABASE: zod.string().optional(),

        // The node's OWN SQLite state file (`node_config`, `cluster_node`).
        // Exists from the first millisecond, before the swarm and before the
        // global Postgres, so it is the platform's pre-setup source of truth.
        // Read by the app and passed to `LocalDatabaseModule.forRoot` — the
        // shared package no longer reads an env var or guesses a default path.
        NODE_LOCAL_DB_PATH: zod.string().default('/app/data/local.db'),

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
        DOCKER_HOST: zod.string().optional(),
        DOCKER_PORT: zod.coerce.number().int().min(1).max(65535).optional(),

        // Web App URLs (for trusted origins)
        APP_URL: zod.url().optional(), // Private Docker network URL

        // Managed-web tunnel: which Cloudflare provider app owns the web's
        // dedicated tunnel (default: first tunnel-capable app).
        CLOUDFLARE_WEB_TUNNEL_PROVIDER_ID: zod.string().optional(),

        // Authentication. The platform secret is generated on a node's first boot and shared through the join
        // (SEC-100); `AUTH_SECRET` remains only for the legacy column reader and the one-time import of an old root.
        AUTH_SECRET: zod.string().optional(),
        AUTH_BASE_DOMAIN: zod.string().optional(),
        // WebAuthn relying-party coordinates. The RP ID must be the PARENT domain (the page runs on the web origin,
        // the API answers on `api.<domain>`); pin both when the public hostnames do not follow AUTH_BASE_DOMAIN.
        // HTTP relay for outbound mail (`AUTH-015`). Absent means no transport: production sends nothing.
        MAIL_WEBHOOK_URL: zod.string().url().optional(),
        PASSKEY_RPID: zod.string().optional(),
        PASSKEY_ORIGIN: zod.string().optional(),
        // GitHub sign-in. The factory only registers the provider when both are present.
        GITHUB_CLIENT_ID: zod.string().optional(),
        GITHUB_CLIENT_SECRET: zod.string().optional(),
        DEV_AUTH_KEY: zod.string().optional(),
        DEFAULT_ADMIN_EMAIL: zod.email().optional(),
        DEFAULT_ADMIN_PASSWORD: zod.string().optional(),
        DEFAULT_ADMIN_NAME: zod.string().optional().default('Admin'),
        GITHUB_WEBHOOK_SECRET: zod.string().optional(),
        DEPLOYMENT_UPLOAD_DIR: zod
            .string()
            .optional()
            .default('/tmp/deployer-uploads'),
        APP_DOCKER_IMAGE_SCAN_PARALLELISM: zod.coerce
            .number()
            .int()
            .min(1)
            .optional()
            .default(5),
        APP_DOCKER_IMAGE_SCAN_IMAGE_PARALLELISM: zod.coerce
            .number()
            .int()
            .min(1)
            .optional()
            .default(3),
        TRUSTED_ORIGINS: zod.string().optional(),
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
        // Dev side-by-side marker: a web app is already running outside the
        // API's supervision (dev:local, dev:web). The API must NOT spawn its
        // own managed web container and must NOT serve the /manage/web-app page.
        MANAGED_WEB_APP_EXTERNAL: booleanEnv().default(false),
        // Seed value for the managed_web_app.enabled platform flag. The DB wins
        // after first boot; this only seeds the initial state.
        MANAGED_WEB_APP_ENABLED: booleanEnv().default(true),
        // Image override for the API-spawned managed web container.
        // Default: same release tag as the API image (compatibility guarantee).
        MANAGED_WEB_APP_IMAGE: zod.string().min(1).optional(),
        // Web container name on the PLATFORM network that serves
        // web.<prefix>deployer.localhost (explicit). Compose side-by-side
        // stacks pass their web container/alias (e.g. `web-dev`); prod can
        // leave it empty → the managed web container is used when enabled.
        DEPLOYER_WEB_TARGET: emptyableString().optional(),
        // API container name/alias on the PLATFORM network that Traefik
        // routes api.<prefix>deployer.localhost to. Compose passes its own
        // container name (e.g. `api-dev`); when unset the supervisor resolves
        // it from the container id (docker embedded DNS) or falls back to the
        // host gateway.
        DEPLOYER_API_TARGET: emptyableString().optional(),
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
        // ACME contact e-mail for the Let's Encrypt resolver used by the `direct`
        // public lane when it is configured with TLS.
        DEPLOYER_TRAEFIK_ACME_EMAIL: zod
            .string()
            .optional()
            .default('admin@example.com'),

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
        NODE_AGENT_IMAGE: zod.string().default('deployer-svc-node-agent:dev'),
        // Opt-in (default false): the swarm runs the agent as a GLOBAL service (one task per node) instead of the host
        // container setup/the API create. MUTUALLY EXCLUSIVE — both would own the run volume's socket and the host's
        // `deployer-mesh` interface. The default is the container: the agent must exist BEFORE Swarm, which advertises
        // the address it creates. See `docs/architecture/node-agent-service.md`.
        NODE_AGENT_SWARM_MODE: booleanEnv().default(false),
        // The agent's NODE DOOR, as mounted into the deployment. Its container binds `/run/deployer-node/agent.sock` by
        // default, which is also this default — so a deployment that mounts the run volume names nothing.
        //
        // Image of the per-node doors (nginx) the mesh agent runs in front of
        // Traefik's local and private entrypoints.
        DEPLOYER_DOOR_IMAGE: zod.string().min(1).default('nginx:alpine'),
        //
        // Connector replicas for the `tunnel` public lane. Cloudflare allows UP TO
        // 25 connectors on ONE tunnel and load-balances across them, so high
        // availability comes from replicas rather than from extra tunnels — which
        // keeps the Cloudflare side fixed no matter how many nodes the fleet grows
        // to. The spec caps them at one per node (`placementMaxReplicasPerNode`).
        DEPLOYER_CLOUDFLARED_REPLICAS: zod.coerce
            .number()
            .int()
            .min(1)
            .max(25)
            .default(1),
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
        // is computed by RedisSupervisorService.getConnectionUrl(). Override
        // with DEPLOYER_REDIS_URL when pointing at an external/existing Redis.
        DEPLOYER_REDIS_URL: zod
            .string()
            .optional()
            .default('redis://deployer-redis:6379'),
        DEPLOYER_REDIS_IMAGE: zod.string().min(1).default('redis:7-alpine'),
        // Optional host bind for debugging (the container is headless by
        // default — in-network consumers never need a host port).
        DEPLOYER_REDIS_PORT: zod.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .optional(),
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
        MANAGED_GLOBAL_DB_PASSWORD: zod.string().optional().default('deployer'),
        MANAGED_GLOBAL_DB_NAME: zod.string().optional().default('deployer'),
        MANAGED_GLOBAL_DB_IMAGE: zod
            .string()
            .min(1)
            .default('postgres:16-alpine'),

        // ─── Global DB connection pool (per process) ─────────────────────
        // Every process opens its OWN pool, so the fleet-wide ceiling is
        // `GLOBAL_DB_POOL_MAX × <processes>` and must stay under Postgres'
        // `max_connections` (100 by default) minus ~20 reserved for admin
        // work. Defaults: 10 per process × the full stack (BFF + 5 services +
        // api + setup ≈ 8 pools) = 80, leaving 20 of headroom. BFF and the
        // services may lower `MAX` to 5 on small hosts.
        // `MIN = 0` because most processes are idle most of the time: a
        // non-zero floor is multiplied by the process count and held open
        // even when nothing queries.
        GLOBAL_DB_POOL_MAX: zod.coerce
            .number()
            .int()
            .min(1)
            .max(200)
            .default(10),
        GLOBAL_DB_POOL_MIN: zod.coerce
            .number()
            .int()
            .min(0)
            .max(200)
            .default(0),
        GLOBAL_DB_POOL_IDLE_TIMEOUT_MS: zod.coerce
            .number()
            .int()
            .min(1_000)
            .default(30_000),
        GLOBAL_DB_POOL_CONNECTION_TIMEOUT_MS: zod.coerce
            .number()
            .int()
            .min(1_000)
            .default(10_000),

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
        MANAGED_TRAEFIK_WEB_HOST: emptyableString().optional(),
        MANAGED_TRAEFIK_API_HOST: emptyableString().optional(),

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
        // Max manager count (quorum cap) for the platform master election.
        SWARM_QUORUM_MAX: zod.coerce.number().int().min(1).default(3),

        // ─── Master election / failover (P4/P5 — docs/swarm-orchestration/02/03) ──
        // Evaluation cadence: stable (settled) vs volatile (churn) intervals.
        SWARM_ELECTION_EVAL_STABLE_MS: zod.coerce
            .number()
            .int()
            .min(500)
            .default(15000),
        SWARM_ELECTION_EVAL_VOLATILE_MS: zod.coerce
            .number()
            .int()
            .min(250)
            .default(5000),
        // Minimum time between two leadership takeovers (anti-flap).
        SWARM_ELECTION_COOLDOWN_MS: zod.coerce
            .number()
            .int()
            .min(0)
            .default(60000),
        // Hysteresis: a challenger must beat the current master by this delta.
        SWARM_ELECTION_DELTA_MASTER: zod.coerce
            .number()
            .min(0)
            .max(1)
            .default(0.25),
        // Max silence of the master heartbeat before SUSPECT.
        SWARM_HEARTBEAT_TTL_MS: zod.coerce
            .number()
            .int()
            .min(1000)
            .default(30000),
        // SUSPECT → CONFIRMED_DOWN grace window.
        SWARM_MASTER_GRACE_MS: zod.coerce.number().int().min(0).default(15000),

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
        MANAGED_DATABASE_PASSWORD: zod.string().optional().default('deployer'),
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

        // NOTE: bare BACKUP_PATH / STORAGE_PATH were DELETED — nothing read them,
        // and the real paths are the TRAEFIK_-prefixed pair below plus
        // TRAEFIK_CONFIG_BASE_PATH. A second, unread spelling of the same idea is
        // how `BACKUP_PATH` silently did nothing while looking configurable.
        TRAEFIK_CONFIG_BASE_PATH: zod
            .string()
            .optional()
            .default('/app/traefik-configs'),
        TRAEFIK_BACKUP_PATH: zod
            .string()
            .optional()
            .default('/app/traefik-configs/backups'),
        TRAEFIK_STARTUP_SYNC_ENABLED: booleanEnv().optional().default(true),
        TRAEFIK_FAIL_ON_STARTUP_ERROR: booleanEnv().optional().default(false),
        TRAEFIK_CLEANUP_ON_STARTUP: booleanEnv().optional().default(false),
        // Named docker volume that SHARES the generated configs between the
        // API container (writes) and the Traefik container (mount read-only).
        // Binding the VOLUME NAME (not a container path) into Traefik is what
        // makes the file provider actually see the config — a container
        // -internal path is invisible to the host.
        TRAEFIK_CONFIG_VOLUME: zod
            .string()
            .min(1)
            .default('deployer-traefik-config'),

        // Database seeding & bootstrap
        // Using .default() which reads from process.env via expandVariables
        DISABLE_AUTO_SCAN: booleanEnv().default(false),
        ENABLE_SEEDING: booleanEnv().default(false),
        // ADMIN_BOOTSTRAP — canonical switch for the post-migration admin
        // bootstrap (defaults to `auto`, resolved by ProvisioningPolicy):
        //   auto  → mode-based default (compose/explicit-provided DB ⇒ always;
        //           managed/manual wizard ⇒ when_empty)
        //   true  → ensure the default admin on every ready boot
        //   false → never auto-create the admin (wizard/manual only)
        // Deprecated aliases (honoured only when ADMIN_BOOTSTRAP is unset):
        //   ENABLE_DEV_BOOTSTRAP (dev) and ENABLE_SEEDING (prod).
        ADMIN_BOOTSTRAP: zod.enum(['auto', 'true', 'false']).default('auto'),
        // Dev first-run bootstrap — DEPRECATED alias for ADMIN_BOOTSTRAP in
        // dev (kept for .env/.env.example compatibility; logs a warning when
        // used without ADMIN_BOOTSTRAP). When NODE_ENV !== 'production' the
        // orchestrator ensures the default admin after global migrations
        // (mode default: always for a provided DB, when_empty for wizard).
        ENABLE_DEV_BOOTSTRAP: booleanEnv().default(true),
        SKIP_MIGRATIONS: booleanEnv().optional().default(false),

        // How many deployment queue jobs the runtime executes at once.
        DEPLOYMENT_WORKER_CONCURRENCY: zod.coerce
            .number()
            .int()
            .min(1)
            .max(16)
            .optional()
            .default(1),
        // Scanner runner shared container
        SCANNER_RUNNER_IMAGE: zod
            .string()
            .optional()
            .default('deployer-scanner-runner:latest'),
        SCANNER_APP_IDLE_TIMEOUT_MS: zod.coerce
            .number()
            .int()
            .min(60_000)
            .optional()
            .default(600_000),
        // Absolute path to the infra/docker/scanner-runner build context — only
        // needed when the default cwd-relative resolution cannot find it.
        SCANNER_RUNNER_BUILD_CONTEXT: zod.string().optional(),

        // Mesh / distributed runtime
        MESH_NODE_ID: zod.string().optional(),
        MESH_BOOTSTRAP_PEERS: zod.string().optional(),
        MESH_STREAM_SHARED_SECRET: zod.string().optional(),
        // NOTE: the mesh tuning knobs that used to live here
        // (MESH_SYNC_INTERVAL_MS, MESH_PING_SAMPLES, MESH_PING_TIMEOUT_MS,
        // MESH_PEER_MIN, MESH_PEER_IMPROVEMENT_THRESHOLD,
        // MESH_PEER_MAX_REPLACEMENTS, MESH_PEER_LATENCY_BUDGET_MS,
        // MESH_CONTROL_ENVELOPE_TRUST_REQUIRED, MESH_TRUST_STRICT_AUTO_ROLLBACK)
        // were DELETED: they had no readers. Mesh tuning is owned by
        // SystemMeshConfigService (local SQLite `node_mesh_config`), which seeds
        // its own documented defaults — so an env override that nothing read was
        // a second, silent place to set a value that had no effect.
        MESH_PEER_MAX: zod.coerce.number().int().optional(),
        MESH_CONTROL_ENVELOPE_SIGNING_KEY: zod.string().optional(),
        MESH_CONTROL_ENVELOPE_SIGNING_KID: zod.string().optional(),
        // These two ARE read (via `process.env[name]` inside the mesh services),
        // so they stay until those reads move to a config service.
        MESH_TRUST_STRICT_MIN_ACK_RATIO: zod.coerce.number().optional(),
        MESH_TRUST_STRICT_MAX_ACK_AGE_SECONDS: zod.coerce
            .number()
            .int()
            .optional(),
        MESH_TRUST_STRICT_ROLLOUT_WAVE_SIZE: zod.coerce
            .number()
            .int()
            .optional(),
        MESH_REPLAY_WINDOW_MS: zod.coerce.number().int().optional(),
        MESH_STRICT_REPLAY_GUARD: booleanEnv().optional().default(false),

        // Shared
        ...sharedEnvVars,
    })
    .superRefine((data, ctx) => {
        // SETUP_AUTO=true without SETUP_AUTO_DATABASE_URL: Postgres is
        // auto-provisioned on demand via PostgresContainerService (dockerode).
        // SETUP_AUTO=true with SETUP_AUTO_DATABASE_URL: use the URL directly
        // (probed — fails boot hard when unreachable), persist to SQLite.
        // SETUP_AUTO=false (production): database URL is resolved by the
        // setup sub-app from the local SQLite node_config — never from env
        // at runtime.
        // There is NO "local-only" (no-Postgres) mode — the global database
        // is mandatory even in dev.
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
    password: zod.string().optional().default('deployer'),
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
    webHost: emptyableString().optional(),
    apiHost: emptyableString().optional(),
})
export type ManagedTraefikEnv = zod.infer<typeof managedTraefikSchema>

export const managedDatabaseSchema = zod.object({
    enabled: booleanEnv().default(false),
    instances: zod.string().optional(),
    url: zod.string().optional(),
    host: zod.string().optional().default('database'),
    port: zod.coerce.number().int().min(1).max(65535).default(5432),
    user: zod.string().optional().default('deployer'),
    password: zod.string().optional().default('deployer'),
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
    const host = managed.host ?? 'global-db'
    const port = managed.port ?? 5432
    const user = managed.user ?? 'deployer'
    const password = managed.password ?? 'deployer'
    const database = managed.name ?? 'deployer'
    return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`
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
        webHost: 'MANAGED_TRAEFIK_WEB_HOST',
        apiHost: 'MANAGED_TRAEFIK_API_HOST',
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

/** Service name → its flat-key mapping (each service key maps to exactly one flat env name). */
type ManagedServiceFlatMap = {
    [Service in ManagedServiceName]: Record<string, string>
}

const MANAGED_SERVICE_FLAT_MAP =
    MANAGED_SERVICE_FLAT_KEYS as ManagedServiceFlatMap

/** Flat env source — either a parsed record or an EnvService-like getter. */
type ManagedEnvSource = Record<string, unknown> | { get(key: string): unknown }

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
            webHost: read('traefik', 'webHost'),
            apiHost: read('traefik', 'apiHost'),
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
    }) as ManagedServicesEnv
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
        .string()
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

export {
    trimTrailingSlash,
    guardedUrl,
    parseDebugScopes,
} from '@deployer/env/utils'
export * from '@deployer/env/constants'
export * from '@deployer/env/services'
export * from '@deployer/env/validate'
export * from './node-id'
