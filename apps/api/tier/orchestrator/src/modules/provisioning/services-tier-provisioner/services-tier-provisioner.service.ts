import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import type { DockerEngineShape } from '@deployer/docker'
import { platformOverlayForPrefix } from '@deployer/docker'
import {
    apiServiceName,
    apiServicePort,
    DB_SERVICES,
    resolvePlatformDbUrl,
    resolveServiceDbUrl,
    WORKER_SCOPES,
    WORKER_SERVICES,
    workerServiceName,
    workerServicePort,
    type ApiEnv,
    type ApiServiceName,
    type DbService,
    type ManagedGlobalDbEnv,
    type WorkerScopeName,
    type WorkerServiceName,
} from '@deployer/env'
import { nodeDoorFromEnv, type NodeDoorClient } from '@deployer/mesh-client'
import {
    NODE_AGENT_ADMIN_RUN_DIR,
    NODE_AGENT_ADMIN_VOLUME,
    NODE_AGENT_RUN_DIR,
    NODE_AGENT_RUN_VOLUME,
    projectionAppSecretsVolume,
} from '@deployer/node-agent-container'
import { EnvService } from '@deployer/shared/config/env/env.module'

/**
 * The tier apps that perform operator actions on their node's agent over the admin door — direct evidence only:
 * `fleet` performs operator door calls (via `MeshCoreModule`) and reads/writes `ClusterSettings` (via
 * `IngressLanesService`) to cut a member out of the roster for the ingress and issue the enrollment token;
 * `runtime` hosts `NodeStateModule`, whose `NodeConfigRepository` reads/writes the agent record over the admin
 * door (`agentNodeRecords({ door: 'admin' })`). Every other service keeps the service door only.
 *
 * Direct-only is load-bearing: `project` reaches `ClusterSettings` only transitively through `IngressLanesService`,
 * so it is not a member; following transitive `DatabaseModule` → `NodeStateModule` imports would widen this to all
 * six apps and is rejected. The orchestrator also hosts `NodeStateModule` but is compose-run, not
 * provisioner-scheduled, so adding it here would be inert.
 */
const ADMIN_DOOR_APPS: ReadonlySet<string> = new Set(['fleet', 'runtime'])

/** Tier apps that read secrets from the agent projection volume instead of the shared local DB (phase 3: all scheduled tier apps). */
const PROJECTION_ENABLED_APPS: ReadonlySet<string> = new Set([
    'health',
    'identity',
    'project',
    'bff',
    'fleet',
    'runtime',
    'jobs',
    'agent',
])

/**
 * Tier apps that still mount the shared local DB read-write at `/app/data`.
 * Orchestrator is the one documented phase-4 exception (setup writer, compose-run
 * and not scheduler-scheduled; no scheduled tier app gets `/app/data`).
 */
const LOCAL_DB_APPS: ReadonlySet<string> = new Set(['orchestrator'])

/** Where a projection-enabled tier app mounts its OWN per-app secret volume, read-only. */
export const PROJECTION_TIER_DIR = '/run/deployer-secrets'
/** Each app gets its own volume (`deployer-node-secrets-<app>`), never the shared base volume. */
export function projectionVolumeName(app: string): string {
    return projectionAppSecretsVolume(app)
}

/** A configuration key this provisioner reads. */
type EnvKey = keyof ApiEnv

/**
 * The microservices tier, as settings rather than as compose containers.
 *
 * ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
 * `API_SERVICES` in `@deployer/env` declares the service names, their default
 * ports, and — through `apiServiceUrl()` — that a service's NAME is its ADDRESS
 * (`http://svc-<name>:<port>`). That is the whole routing contract, so this file
 * must not restate it. It only holds what a SERVICE cannot know about itself:
 * which workspace package to image, and which port to bind.
 *
 * ── WHY THE NAMES ARE TYPED ────────────────────────────────────────────────
 * `name` is `ApiServiceName`, so a name that is not in the catalog does not
 * compile. A service scheduled under a name the BFF does not dial is a tier that
 * reports healthy while nothing routes to it.
 */
export const SERVICE_TIER = [
    {
        name: 'health',
        pkg: '@deployer/svc-health',
        src: 'api/tier/health',
        imageVar: 'DEPLOYER_SVC_HEALTH_IMAGE',
        versionVar: 'DEPLOYER_SVC_HEALTH_VERSION',
    },
    {
        name: 'identity',
        pkg: '@deployer/svc-identity',
        src: 'api/tier/identity',
        imageVar: 'DEPLOYER_SVC_IDENTITY_IMAGE',
        versionVar: 'DEPLOYER_SVC_IDENTITY_VERSION',
    },
    {
        name: 'project',
        pkg: '@deployer/svc-project',
        src: 'api/tier/project',
        imageVar: 'DEPLOYER_SVC_PROJECT_IMAGE',
        versionVar: 'DEPLOYER_SVC_PROJECT_VERSION',
    },
    {
        name: 'fleet',
        pkg: '@deployer/svc-fleet',
        src: 'api/tier/fleet',
        imageVar: 'DEPLOYER_SVC_FLEET_IMAGE',
        versionVar: 'DEPLOYER_SVC_FLEET_VERSION',
    },
    {
        name: 'runtime',
        pkg: '@deployer/svc-runtime',
        src: 'api/tier/runtime',
        imageVar: 'DEPLOYER_SVC_RUNTIME_IMAGE',
        versionVar: 'DEPLOYER_SVC_RUNTIME_VERSION',
    },
    {
        name: 'jobs',
        pkg: '@deployer/svc-jobs',
        src: 'api/tier/jobs',
        imageVar: 'DEPLOYER_SVC_JOBS_IMAGE',
        versionVar: 'DEPLOYER_SVC_JOBS_VERSION',
    },
    {
        name: 'agent',
        pkg: '@deployer/svc-agent',
        src: 'api/tier/agent',
        imageVar: 'DEPLOYER_SVC_AGENT_IMAGE',
        versionVar: 'DEPLOYER_SVC_AGENT_VERSION',
    },
] as const satisfies readonly {
    name: ApiServiceName
    pkg: string
    src: string
    imageVar: EnvKey
    // `string`, not `EnvKey`: the per-service versions are not in `apiEnvSchema`
    // yet (B05 integration note), so the process's own environment is the only
    // source. The names match the release manifest's, not a schema key.
    versionVar: string
}[]

/** The base tier apps, before the standalone queue workers are added. */
export type BaseAppName = (typeof SERVICE_TIER)[number]['name'] | 'bff'

type WorkerCatalogName = `${WorkerScopeName}-worker`

/** Every app the tier schedules, by catalog name: the key an image/version override is looked up by. */
export type TierAppName = BaseAppName | WorkerCatalogName

/**
 * The image to schedule for ONE app, when it differs from this process's own
 * environment: a single-service upgrade names one app and leaves the rest on the
 * tags the orchestrator already holds. Workers are addressed by their own
 * catalog name (`execution-worker`, …), not their base app's.
 */
export type TierImageOverrides = Partial<Record<TierAppName, string>>

/**
 * The version to report for ONE app, when it differs from this process's own
 * environment: a single-service upgrade names one app, and every other app keeps
 * the version the orchestrator was started with. Workers are addressed by their
 * own catalog name (`execution-worker`, …), not their base app's.
 */
export type TierVersionOverrides = Partial<Record<TierAppName, string>>

type WorkerServiceEntry = (typeof WORKER_SERVICES)[WorkerServiceName]

/** One queue worker, derived from the env catalog so its scope, name and port have one source. */
export interface WorkerTierEntry {
    /** The catalog key (`execution-worker`, …). */
    readonly name: WorkerCatalogName
    readonly scope: WorkerScopeName
    /** The worker's OWN image variable — standalone worker images, never a base tier image. */
    readonly imageVar: WorkerServiceEntry['imageEnv']
    /** The worker's OWN version variable, read from the process environment. */
    readonly versionVar: WorkerServiceEntry['versionEnv']
    /** The base app for mounts, DB, auth and door checks (`maintenance-worker` → `bff`). */
    readonly bareName: BaseAppName
    /** The in-container port the worker binds. */
    readonly port: number
}

/** Purpose scope to the base tier app whose mounts, DB, auth and doors it inherits. */
const WORKER_BASE_APP: Readonly<Record<WorkerScopeName, BaseAppName>> = {
    execution: 'runtime',
    delivery: 'identity',
    maintenance: 'bff',
    reconciliation: 'fleet',
}

export const WORKER_TIER: readonly WorkerTierEntry[] = WORKER_SCOPES.map(
    (scope): WorkerTierEntry => {
        const name: WorkerCatalogName = `${scope}-worker`
        const service = WORKER_SERVICES[name]
        return {
            name,
            scope,
            imageVar: service.imageEnv,
            versionVar: service.versionEnv,
            bareName: WORKER_BASE_APP[scope],
            port: workerServicePort(scope),
        }
    }
)

/** One scheduled app, as the provisioner needs to describe it. */
export interface ScheduledApp {
    /** The swarm service name, which is also the DNS name on the overlay. */
    name: string
    /** The base catalog name (`health`, `bff`, …), used to choose mounts, DB, auth and doors. */
    bareName: BaseAppName
    /** The catalog key an image/version override targets (workers use their own worker key). */
    catalogName: TierAppName
    /** Set for queue workers only; base apps leave it undefined. */
    workerScope?: WorkerScopeName
    /** The image tag the orchestrator schedules (built by compose, or pulled from a registry). */
    image: string
    /** The app's OWN version, or null when the deployment names none. Never a sibling's. */
    version: string | null
    /** The in-container port the app binds. */
    port: number
}

/**
 * How the tier is allowed to scale, read from the deployment environment.
 *
 * These flags are not in the shared `apiEnvSchema` yet (B05 integration note): the provisioner only forwards them,
 * and the apps read their own copy. Defaults describe a single-node install: no HA, and `local` SSE fan-out.
 */
export type TierReplicaFlags = {
    readonly ha: boolean
    readonly statelessReplicas: number
    readonly statefulReplicas: number
    readonly sseFanout: 'local' | 'redis'
}

/**
 * Apps whose request handling holds no stream: safe to replicate whenever HA is on.
 * `jobs` is deliberately not here: queue consumption stays conservative (non-stateless
 * policy, so it does not scale with stateless HA) until job throughput policy is set.
 */
const STATELESS_TIER_APPS: ReadonlySet<string> = new Set([
    'health',
    'identity',
    'project',
])

/**
 * Apps that must never scale past one replica, regardless of HA or fan-out flags.
 * `agent` keeps its plans and audit trail in process memory, so a second replica
 * would hold a divergent plan store and duplicate audit records.
 */
const SINGLETON_TIER_APPS: ReadonlySet<string> = new Set(['agent'])

/** Read the HA flags from an environment record (the process's own, by default). Pure, so a spec can drive it. */
export function tierReplicaFlags(
    env: NodeJS.ProcessEnv = process.env
): TierReplicaFlags {
    const count = (raw: string | undefined, fallback: number): number => {
        if (raw === undefined || raw.trim() === '') return fallback
        const parsed = Number(raw)
        return Number.isFinite(parsed) && parsed >= 1
            ? Math.trunc(parsed)
            : fallback
    }
    const flag = (raw: string | undefined): boolean =>
        raw !== undefined &&
        ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase())

    return {
        ha: flag(env.DEPLOYER_TIER_HA),
        statelessReplicas: count(env.DEPLOYER_TIER_STATELESS_REPLICAS, 2),
        statefulReplicas: count(env.DEPLOYER_TIER_STATEFUL_REPLICAS, 2),
        sseFanout:
            env.DEPLOYER_SSE_FANOUT?.trim().toLowerCase() === 'redis'
                ? 'redis'
                : 'local',
    }
}

/**
 * Auth mode for one tier app. Identity owns the auth tables in its own database,
 * so identity keeps local Better Auth and every other app — including the BFF
 * and every worker — must forward credentials to identity.
 */
export function tierAuthEnvironment(
    appName: TierAppName,
    prefix?: string | null
): string[] {
    if (appName === 'identity') return ['AUTH_PROVIDER=local']
    return [
        'AUTH_PROVIDER=remote',
        `AUTH_SERVICE_URL=http://${apiServiceName('identity', prefix)}:${String(apiServicePort('identity'))}`,
    ]
}

/**
 * How many replicas one tier app gets.
 *
 * ── WHY STATELESS APPS SCALE FIRST ──────────────────────────────────────────
 * `health`, `identity` and `project` answer request/response calls and keep no per-client stream, so HA means simply
 * running `statelessReplicas` of them behind the service VIP. Their singleton duties (migrations, the default admin,
 * supervisor convergence) are already leader-gated by `ControlPlaneLeaderService`, so extra replicas cannot double-run
 * them.
 *
 * ── WHY SSE APPS STAY AT ONE UNTIL FAN-OUT EXISTS ───────────────────────────
 * `bff`, `fleet` and `runtime` hold SSE streams and an in-memory event bus. A second replica without a shared bus
 * splits events: a subscriber connected to replica A never sees an event published on replica B, and a streaming
 * response started on a task that is then rolled disappears. `DEPLOYER_SSE_FANOUT=redis` is the operator's statement
 * that the shared fan-out is wired, and only then do these apps take `statefulReplicas`. The singleton duties inside
 * them are leader-gated either way, so this is about event delivery, not about double execution.
 *
 * ── WHY THE AGENT IS ALWAYS A SINGLETON ─────────────────────────────────────
 * `agent` holds its plan store and audit state in memory, so a second replica would
 * split both. It stays at one replica even when HA and Redis fan-out are enabled.
 *
 * An app outside the catalog is treated as stateful: the conservative answer for a name this file does not know.
 */
export function planTierReplicas(app: string, flags: TierReplicaFlags): number {
    if (SINGLETON_TIER_APPS.has(app)) return 1
    if (!flags.ha) return 1
    if (STATELESS_TIER_APPS.has(app))
        return Math.max(1, Math.trunc(flags.statelessReplicas))
    // `bff`, `fleet`, `runtime` — and any name this file does not know, the conservative answer.
    if (flags.sseFanout === 'redis')
        return Math.max(1, Math.trunc(flags.statefulReplicas))
    return 1
}

/**
 * Schedules the BFF + the five services as SWARM SERVICES.
 *
 * ── THE PROFILE THIS SERVES ─────────────────────────────────────────────────
 * `prod` for the microservices tier: compose builds the images and
 * exits, `setup` founds the cluster, and the boot authority schedules the whole
 * tier onto it. The alternative — letting compose own the app containers — is a
 * different product: those containers belong to no cluster, so they have no
 * placement, no restart policy across nodes, and no `docker service ls`
 * visibility. That is precisely what the supervised profile exists to exercise,
 * so compose owning them would have exercised nothing.
 *
 * ── WHY THE ORCHESTRATOR SCHEDULES THEM ─────────────────────────────────────
 * The BFF cannot schedule itself: it does not exist until it is scheduled. The
 * orchestrator is the process that owns the boot decision and is already running
 * when setup hands over, so it is what creates the tier. Once the tier is up the
 * BFF's own supervisors take over the stateful parts (Redis, ingress);
 * scheduling is a ONE-SHOT act, supervision is continuous, and they are
 * different jobs.
 *
 * ── WHY EVERY APP GETS THE SAME ENVIRONMENT ─────────────────────────────────
 * A swarm task inherits NOTHING from the compose project that created it — no
 * `environment:`, no `networks:`, no volumes. So the values below are not
 * conveniences being forwarded, they are the app's entire configuration. Sharing
 * one builder means the BFF and the five services cannot disagree about the
 * database, the auth secret or the service URLs, which is the class of bug that
 * produced the 401s and the split database described in
 * `docker-compose.config.services.yml`.
 *
 * Two things are per-app by definition: the version identity (`DEPLOYER_VERSION`
 * names THIS image, never a sibling's) and each DB-backed app's own database
 * name and credential.
 */
class ServicesTierProvisionerImpl {
    private readonly logger = new Logger('ServicesTierProvisioner')

    /** The agent is asked once, on the first provision — not at boot, which would make a pending agent a boot failure. */
    private bootstrapped = false

    /**
     * The host this node's agent advertises, resolved ONCE at boot.
     *
     * A replica of a tier service is addressed by the services' mesh, and `MESH_ADVERTISE_URL` is what a replica
     * advertises so a local caller resolves it. The address the agent advertises is the only one peers can dial (the
     * container's own name is not), so the host comes from the agent — never from this process's own hostname.
     */
    private advertiseHost: string | null = null

    constructor(
        private readonly env: EnvService,
        private readonly docker: DockerEngineShape
    ) {}

    /** The agent's node door. Overridden by tests, which run without an agent socket. */
    protected door(): NodeDoorClient {
        return nodeDoorFromEnv(this.env)
    }

    /**
     * Ask the node's agent where it is reachable, once.
     *
     * A silent door is an answer, not a failure: provisioning continues without the variable and the services join
     * the mesh under their swarm name instead — worse routing, still a working tier.
     */
    async bootstrap(): Promise<void> {
        const status = await this.door().status()
        this.advertiseHost = hostOf(status?.advertiseAddress)
        if (this.advertiseHost === null) {
            this.logger.warn(
                "The node's agent advertises no address: the tier joins the mesh under its swarm name, not the node's"
            )
        }
    }

    /**
     * Schedule the tier, idempotently, and return what was scheduled.
     *
     * ── WHY IDEMPOTENT RATHER THAN RECREATE ─────────────────────────────────
     * Provisioning must be safely re-runnable — an operator retries a failed
     * onboarding, and the handover may be called again. Recreating would roll a
     * healthy tier and turn a harmless retry into an outage. An existing service is
     * CONVERGED instead: the spec is compared and only updated when it actually
     * differs, so a no-op re-run stays a no-op.
     */
    async ensureTier(
        managedWeb: boolean | null = null,
        imageOverrides: TierImageOverrides = {},
        versionOverrides: TierVersionOverrides = {}
    ): Promise<ScheduledApp[]> {
        if (!this.bootstrapped) {
            await this.bootstrap()
            this.bootstrapped = true
        }

        const overlay = this.platformNetworkName()
        await this.ensureOverlay(overlay)
        await runPromiseUnwrapped(
            Effect.forEach(
                [...PROJECTION_ENABLED_APPS].map((app) =>
                    projectionVolumeName(app)
                ),
                (name) => this.docker.volumes.ensure(name),
                { concurrency: 'unbounded' }
            )
        )

        const scheduled: ScheduledApp[] = []

        // ── SERVICES FIRST, THE BFF LAST ────────────────────────────────────
        // The orchestrator is already running (it answered this request), so it
        // leads the table as a converged no-op; the services follow, and the BFF
        // is public surface that comes up once its backends exist.
        for (const service of SERVICE_TIER) {
            scheduled.push(
                await this.ensureApp(
                    overlay,
                    this.serviceApp(service),
                    managedWeb,
                    imageOverrides,
                    versionOverrides
                )
            )
        }

        // Standalone queue workers run after the base services and before the
        // BFF, which stays the last service scheduled.
        for (const worker of WORKER_TIER) {
            scheduled.push(
                await this.ensureApp(
                    overlay,
                    this.workerApp(worker),
                    managedWeb,
                    imageOverrides,
                    versionOverrides
                )
            )
        }

        scheduled.push(
            await this.ensureApp(
                overlay,
                this.bffApp(),
                managedWeb,
                imageOverrides,
                versionOverrides
            )
        )

        this.logger.log(
            `Microservices tier scheduled: ${scheduled.map((a) => a.name).join(', ')}`
        )
        return scheduled
    }

    /** The BFF: the tier's only public HTTP surface. */
    private bffApp(): ScheduledApp {
        return {
            name: this.serviceName('bff'),
            bareName: 'bff',
            catalogName: 'bff',
            // OPTIONAL by schema so a dev stack that never schedules the tier need not set
            // it; `ApiServiceProvisioner` refuses to hand over in prod without it. Narrowed
            // to a string here because `ensureApp` rejects an empty image by name.
            image: this.env.get('DEPLOYER_BFF_IMAGE') ?? '',
            // Read from `process.env` directly: the per-app version keys are not in
            // `apiEnvSchema` yet (B05 integration note), and an empty value is not a
            // version — the app then reports none rather than an empty string.
            version: versionOf(process.env.DEPLOYER_BFF_VERSION),
            port: this.env.get('SETUP_API_PORT'),
        }
    }

    /** One service, from the tier table above. */
    private serviceApp(service: (typeof SERVICE_TIER)[number]): ScheduledApp {
        return {
            name: this.serviceName(service.name),
            bareName: service.name,
            catalogName: service.name,
            // One tag per service, so an operator can pin ONE service without
            // rebuilding the other five. OPTIONAL by schema; an empty value is
            // rejected by name in `ensureApp` rather than becoming an unpullable
            // service whose failure mentions a manifest.
            image: this.env.get(service.imageVar) ?? '',
            // THIS service's version, never a sibling's: the release manifest gives
            // each app its own. `process.env` for the same reason as the BFF above.
            version: versionOf(process.env[service.versionVar]),
            port: this.servicePort(service.name),
        }
    }
    /** One queue worker, from its own standalone image and version variables. */
    private workerApp(worker: WorkerTierEntry): ScheduledApp {
        return {
            name: workerServiceName(
                worker.scope,
                this.env.get('DEPLOYER_PREFIX')
            ),
            bareName: worker.bareName,
            catalogName: worker.name,
            workerScope: worker.scope,
            image: this.env.get(worker.imageVar) ?? '',
            version: versionOf(process.env[worker.versionVar]),
            port: worker.port,
        }
    }

    /**
     * Prefix + name, from the catalog's one naming rule.
     *
     * The BFF reaches a service as `http://svc-<name>:<port>`, so the SWARM
     * SERVICE NAME must be `svc-<name>` — never `<name>` and never
     * `deployer-svc-<name>`. A prefix, when the operator set one, must ALSO reach
     * the app's own resolution (see the env builder), or the two sides disagree
     * and every call is `ENOTFOUND`.
     */
    private managedGlobalEnv(): ManagedGlobalDbEnv {
        return {
            enabled: this.env.get('MANAGED_GLOBAL_DB_ENABLED'),
            url: this.env.get('MANAGED_GLOBAL_DB_URL'),
            host: this.env.get('MANAGED_GLOBAL_DB_HOST'),
            port: this.env.get('MANAGED_GLOBAL_DB_PORT'),
            user: this.env.get('MANAGED_GLOBAL_DB_USER'),
            password: this.env.get('MANAGED_GLOBAL_DB_PASSWORD'),
            name: this.env.get('MANAGED_GLOBAL_DB_NAME'),
            image: this.env.get('MANAGED_GLOBAL_DB_IMAGE'),
        }
    }

    private serviceName(name: string): string {
        return apiServiceName(name, this.env.get('DEPLOYER_PREFIX'))
    }

    /**
     * The port a service binds, from the catalog — the same value the BFF dials.
     *
     * It is passed as the app's own env below, so bind and dial cannot disagree.
     * A name outside `API_SERVICES` does not compile (`SERVICE_TIER` is typed), so
     * there is no default to fall back to.
     */
    private servicePort(name: ApiServiceName): number {
        return apiServicePort(name)
    }

    /**
     * Create or converge ONE app as a swarm service.
     */
    private async ensureApp(
        overlay: string,
        app: ScheduledApp,
        managedWeb: boolean | null,
        imageOverrides: TierImageOverrides,
        versionOverrides: TierVersionOverrides
    ): Promise<ScheduledApp> {
        // ── ONE APP'S IMAGE, WITHOUT A SECOND SOURCE OF TRUTH ────────────────
        // An override names ONE app for a single-service upgrade; every other app
        // keeps the tag from this process's own environment. `process.env` is never
        // written, so the ambient tags stay what the next convergence reads.
        const override = imageOverrides[app.catalogName]?.trim() ?? ''
        const image = override !== '' ? override : app.image

        // ── THE VERSION THAT MATCHES THE IMAGE ───────────────────────────────
        // A single-service upgrade moves one app to a new image, so the rest of the
        // tier must NOT start reporting that version. `app.version` is the ambient
        // answer from this process's own environment; a blank override is absent.
        const versionOverride = versionOverrides[app.catalogName]?.trim() ?? ''
        const version = versionOverride !== '' ? versionOverride : app.version

        // An EMPTY image (not undefined) is the failure mode: the schema already
        // guarantees the variable is a string when present, so the operator needs
        // the name to fix it rather than a service created with `Image: ""` that
        // fails to pull with a message about a manifest.
        if (image.length === 0) {
            throw new Error(
                `No image configured for ${app.name}. Set the image tag for this app ` +
                    `(produced by the compose build services) before onboarding.`
            )
        }

        const spec: SwarmServiceSpecInput = {
            name: app.name,
            image,
            mode: 'replicated',
            // HA is opt-in and stateful-aware: `planTierReplicas` keeps an SSE app at ONE
            // unless the operator has wired the Redis fan-out that makes a second replica
            // correct. Singleton duties are leader-gated either way, so the decision here
            // is about event delivery, not about double execution.
            // Queue workers are pinned to ONE replica: their queue claims are lease-safe,
            // so scaling is possible later, but one consumer per scope is the conservative
            // default and keeps claim/ack ordering simple.
            replicas:
                app.workerScope !== undefined
                    ? 1
                    : planTierReplicas(app.bareName, tierReplicaFlags()),
            env: this.appEnvironment(app, managedWeb, version),
            // ── ROOT, FOR TWO STRUCTURAL REASONS ─────────────────────────────
            // 1. THE ENGINE SOCKET IS `root:docker`, and a SWARM SERVICE CANNOT be
            //    given a supplementary group (ContainerSpec has `User`, no
            //    GroupAdd). The apps that hold the socket — bff, fleet, runtime —
            //    therefore get `connect EACCES /var/run/docker.sock` as uid 1001:
            //    the supervisors never converge and the wizard's provisioning
            //    cannot run. Measured on a live prod tier.
            // 2. THE NODE'S SQLITE (`/app/data`) is still shared by the
            //    compose-run orchestrator (the phase-4 exception), and SQLite in
            //    WAL mode needs WRITE access to `-wal`/`-shm` for readers too.
            //    Mixed uids on that volume produce
            //    `StorageFailure: The store is unavailable` (a write failure
            //    reported as an unreachable store) — so the tier must have ONE
            //    identity, and the socket already decides which.
            // The image's non-root default stays the default: this is the tier
            // override. Upgrade path: a filtered socket proxy, after which the
            // whole tier can go back to 1001.
            user: '0:0',
            command: [],
            args: [],
            labels: { 'deployer.platform.role': 'microservice' },
            containerLabels: {},
            mounts: this.appMounts(app.bareName),
            networks: [{ target: overlay, aliases: [app.name] }],
            // ── LIVENESS OF THIS APP, NOT OF THE TIER ─────────────────────────────
            // The compiled API binary's `--healthcheck` flag probes the app's own liveness. `/health` is registered on
            // Express BEFORE Nest boots (see `mountLiveness`), so it answers from the moment the port is bound and a
            // slow module graph is not a dead process. `/health/ready` is deliberately NOT used: it stays 503 until
            // the app's own dependencies pass, and the BFF's aggregate (`/health/platform/ready`) is 503 whenever ANY
            // service is down — health-checking either would fail and roll back a service for a neighbour's fault.
            // The engine needs a health state at all so an update can roll back a task that starts but cannot serve,
            // instead of counting it as a successful rollout.
            healthcheck: {
                test: ['CMD', '/app/bin/app', '--healthcheck'],
                intervalMs: 10_000,
                timeoutMs: 5_000,
                retries: 3,
                startPeriodMs: 30_000,
            },
            // start-first + rollback: the replacement starts before the old task stops, and the engine restores the
            // previous task when the new one does not come up. `parallelism: 1` keeps the tier convergent one app at a
            // time instead of rolling every failed image at once.
            updateConfig: {
                parallelism: 1,
                delayMs: 0,
                order: 'start-first',
                failureAction: 'rollback',
            },
            stopGracePeriodSeconds: 10,
            // `vip`: the BFF dials one stable address per service and the swarm
            // balances across replicas. State is per-service and reached through the
            // database, never through a specific task, so no task affinity is needed.
            endpointMode: 'vip',
            // NO PUBLISHED PORT. Every app is reached through the ingress, and a
            // swarm publish binds every interface of every node — which would expose
            // the internal tier on the host and, worse, let two profiles fight over
            // the same port.
            endpointPorts: [],
            placementPreferences: [],
            placementConstraints: [],
            resourcesLimits: {},
            resourcesReservations: {},
            capabilitiesAdd: [],
        }

        // Created when missing, updated in place (retried against a fresh version) when it exists.
        this.logger.log(
            `Converging ${app.name} from image ${image} on ${overlay}` +
                (override !== '' ? ' (override)' : '')
        )
        await runPromiseUnwrapped(this.docker.swarmServices.reconcile(spec))
        // The scheduled app reports the image and version actually converged, so a
        // caller's log names the override rather than the ambient values.
        return { ...app, image, version }
    }

    /**
     * The environment EVERY app in the tier receives.
     *
     * ── THIS IS THE APP'S ENTIRE CONFIGURATION ──────────────────────────────
     * A swarm task inherits nothing from the compose project: no `environment:`,
     * no network aliases, no volumes. So each value below is load-bearing, and the
     * block comments say which failure each one prevents — every one of them was a
     * real defect in the compose-owned profile.
     */
    private appEnvironment(
        app: ScheduledApp,
        managedWeb: boolean | null,
        version: string | null
    ): string[] {
        const env = [
            `NODE_ENV=production`,
            // The port the app BINDS. Each service reads `APP_PORT`; the BFF kept the
            // monolith's `API_PORT`, so both are set to the same value rather than
            // hoping the app reads the one that was set.
            `APP_PORT=${String(app.port)}`,
            `API_PORT=${String(app.port)}`,
            // Only queue workers carry the process-role contract; base services
            // keep their existing environment unchanged.
            ...(app.workerScope !== undefined
                ? [
                      `DEPLOYER_PROCESS_ROLE=worker`,
                      `DEPLOYER_WORKER_SCOPE=${app.workerScope}`,
                  ]
                : []),
            ...(PROJECTION_ENABLED_APPS.has(app.bareName)
                ? [
                      `NODE_CONFIG_SOURCE=projection`,
                      `NODE_LOCAL_DB_ENABLED=false`,
                      `NODE_CONFIG_PROJECTION_APP=${app.bareName}`,
                  ]
                : [`NODE_LOCAL_DB_PATH=/app/data/local.db`]),
        ]

        // ── THIS APP'S OWN VERSION IDENTITY ──────────────────────────────────
        // A release gives every app its own version, and the upgrade report is per
        // app. Forwarding the orchestrator's own `DEPLOYER_VERSION` would make five
        // services claim to be one image; forwarding a sibling's would be worse.
        // Null means "this deployment names none", so no variable is passed at all
        // — an empty string is not a version. The RELEASE version is the one value
        // that names the whole deployment, so every app gets it.
        if (version !== null) env.push(`DEPLOYER_VERSION=${version}`)
        const releaseVersion = process.env.DEPLOYER_RELEASE_VERSION?.trim()
        if (releaseVersion !== undefined && releaseVersion !== '')
            env.push(`DEPLOYER_RELEASE_VERSION=${releaseVersion}`)

        // ── THE SERVICE'S OWN DATABASE (database-per-service, mandatory) ─────
        // Every DB-backed app — the five database services and the workers that
        // inherit their base app's bare name — gets its OWN database name, URL
        // and credential: never a sibling's, and no mode variable because split
        // topology is the only topology. The stateless BFF (and its maintenance
        // worker) owns no database and receives none of this. A swarm task
        // inherits NONE of this process's `MANAGED_GLOBAL_DB_*`, so the URL is
        // resolved HERE against the deployment's server: the explicit
        // `SERVICE_DB_<SVC>_URL` wins when set, otherwise THIS service's own
        // password builds it. A missing password throws by design (SEC-020):
        // then no URL travels and the service fails by its own key, never an
        // invented password.
        if (isDbService(app.bareName)) {
            env.push(`DB_SERVICE=${app.bareName}`)
            let url: string | null = null
            try {
                url = resolveServiceDbUrl(
                    app.bareName,
                    { ...process.env },
                    this.managedGlobalEnv()
                )
            } catch {
                // Missing credentials: no URL is emitted for this service.
            }
            if (url !== null) env.push(`SERVICE_DB_URL=${url}`)
            const password =
                process.env[
                    `SERVICE_DB_${app.bareName.toUpperCase()}_PASSWORD`
                ]?.trim() ?? ''
            if (password !== '') env.push(`SERVICE_DB_PASSWORD=${password}`)
            // identity OWNS the role tables; every other DB service asks it for
            // the catalogue instead of reading a database it does not own.
            if (app.bareName !== 'identity')
                env.push(`ROLE_CATALOGUE_SOURCE=identity`)
        }

        // ── THE PLATFORM DATABASE (dedicated platform_db) ────────────────────
        // Every database-backed scheduled workload and worker — not only
        // `DbService`s — receives the platform connection. The stateless BFF
        // receives no database credentials at all. Resolve the URL HERE for the
        // same reason as a service URL: a task inherits none of this process's
        // `MANAGED_GLOBAL_DB_*`. A missing password throws by design: then no
        // URL travels and the consumer fails by its own key.
        if (app.name !== this.serviceName('bff')) {
            let platformUrl: string | null = null
            try {
                platformUrl = resolvePlatformDbUrl(
                    { ...process.env },
                    this.managedGlobalEnv()
                )
            } catch {
                // Missing credentials with no explicit URL: emit no URL.
            }
            if (platformUrl !== null) env.push(`PLATFORM_DB_URL=${platformUrl}`)
            const platformPassword =
                process.env.PLATFORM_DB_PASSWORD?.trim() ?? ''
            if (platformPassword !== '')
                env.push(`PLATFORM_DB_PASSWORD=${platformPassword}`)
        }

        // ── AUTH: LOCAL ON IDENTITY, REMOTE EVERYWHERE ELSE ──────────────────
        // Identity's database is the only one holding auth tables, so every
        // other app — BFF and every worker included — forwards credentials to
        // identity.
        env.push(
            ...tierAuthEnvironment(
                app.bareName,
                this.env.get('DEPLOYER_PREFIX')
            )
        )

        // ── THE DATABASE ─────────────────────────────────────────────────────
        // `MANAGED_GLOBAL_DB_ENABLED=false` is the correct answer ON A SUPERVISED
        // STACK, and it is the opposite of the compose-owned profile. There, compose
        // ran `global-db` and every app was told to derive its URL from env. Here the
        // platform owns the database: the mandatory service-release provisioner creates
        // it as a supervised database (that is what "supervised" means), and the URL comes from
        // `node_config`, which setup has just written. Pinning a compose hostname here
        // would point every app at a container that does not exist in this profile.
        env.push(`MANAGED_GLOBAL_DB_ENABLED=false`)

        // ── THE BFF'S BIND PORT ──────────────────────────────────────────────
        // `apps/api/tier/bff` binds `BFF_PORT` (`?? 3007`) and reads it from
        // `process.env` DIRECTLY, while compose, this provisioner and the
        // ingress healthcheck all speak `APP_PORT`. Two names for one port is
        // how a service boots, listens on the wrong one and reports unhealthy
        // forever — measured on a live prod tier: the task listened on 3007,
        // the probe and `dynamic-api.yml` asked for 3005, and every task was
        // killed as `unhealthy container` in a loop until the service was 0/1
        // and `api.<host>` returned 502.
        // The BFF reads `BFF_PORT`; every purpose worker binds its own `APP_PORT`
        // (3108..3111), including maintenance, so only the BFF service gets this.
        if (app.name === this.serviceName('bff')) {
            env.push(`BFF_PORT=${String(app.port)}`)
        }
        // The maintenance worker runs BFF background workflows and dials the BFF
        // over the overlay using the deployment's prefix-aware service name.
        if (app.workerScope === 'maintenance') {
            env.push(
                `BFF_INTERNAL_URL=http://${this.serviceName('bff')}:${String(this.env.get('SETUP_API_PORT'))}`
            )
        }

        // ── THE MESH AGENT'S SOCKET ──────────────────────────────────────────
        // The node's agent is a plain host-network container setup starts. Its socket
        // volume is mounted below; the PATH is what the clients dial.
        env.push(`NODE_AGENT_SOCKET=${NODE_AGENT_RUN_DIR}/agent.sock`)
        // Only the apps that perform operator actions mount the admin volume below; the path is what those clients dial.
        // A service without the mount has no admin socket, which is the split: a compromised service cannot rotate the
        // swarm secret, issue a token, cut a member off or reconfigure the node.
        if (ADMIN_DOOR_APPS.has(app.bareName)) {
            env.push(
                `NODE_AGENT_ADMIN_SOCKET=${NODE_AGENT_ADMIN_RUN_DIR}/admin.sock`
            )
        }

        // ── WHERE THE SERVICES' REPLICAS ARE REACHABLE ──────────────────────
        // A service joins the mesh with `joinServiceMeshOnNode`, which advertises `MESH_ADVERTISE_URL`. Without it the
        // replica advertises its own hostname — a container id inside a swarm task, which no peer can dial, so the
        // replica is listed and never reached. The host is the agent's, because that is the address peers dial; the port
        // is each app's own, because that is where its websocket is served.
        if (this.advertiseHost !== null) {
            env.push(
                `MESH_ADVERTISE_URL=ws://${this.advertiseHost}:${String(app.port)}/mesh/ws`
            )
        }

        // ── WHERE THE INGRESS FINDS ITS ROUTES ──────────────────────────────
        // Traefik runs with its HTTP provider pointed at
        // `http://<public app>:<port>/internal/ingress/traefik-config`, and the
        // DEFAULT for that host is `deployer-api` — the monolith's service name.
        // On this tier the public app is `svc-bff`, so the default resolves to
        // nothing and the provider loops forever:
        //
        //   ERR Provider error: cannot fetch configuration data:
        //     Get "http://deployer-api:3005/internal/ingress/traefik-config":
        //     dial tcp: lookup deployer-api on 127.0.0.11:53: no such host
        //
        // An ingress with no routes answers `404 page not found` for EVERY hostname
        // while all seven services report 1/1 — the most misleading state a
        // supervised stack can be in. `DEPLOYER_API_TARGET` is the documented
        // override the supervisor reads, so naming the BFF here is what makes the
        // ingress route at all.
        env.push(`DEPLOYER_API_TARGET=${this.serviceName('bff')}`)

        // ── WHERE THE BFF FINDS ITS SERVICES ─────────────────────────────────
        // `apiServiceUrl()` derives `http://svc-<name>:<port>` by default, which is
        // exactly the alias registered above on an unprefixed install. On a prefixed
        // install the service alias and `AUTH_SERVICE_URL` carry `-<prefix>`; the
        // prefix is forwarded here so each app's own resolution can apply it.
        const prefix = this.env.get('DEPLOYER_PREFIX')
        if (prefix !== '') env.push(`DEPLOYER_PREFIX=${prefix}`)

        // ── AUTH: ONE PARENT DOMAIN, NO SECRET ───────────────────────────────
        // No secret is handed over: the platform secret is generated by the node on its first boot and shared through the
        // join (SEC-100), and the web app holds none (it asks the API for the session). The parent domain is what makes
        // EVERY subdomain a valid Origin in one value; without it the wizard's own sign-in fails with `Invalid origin`.
        env.push(`AUTH_BASE_DOMAIN=${this.authBaseDomain(prefix)}`)
        env.push(`NEXT_PUBLIC_API_URL=${this.publicOrigin('api', prefix)}`)
        env.push(`NEXT_PUBLIC_APP_URL=${this.publicOrigin('web', prefix)}`)
        // The web app's address as seen from INSIDE the platform: the managed web app is a swarm
        // service, so it answers at its service name on the shared overlay.
        env.push(`APP_URL=${this.managedWebServiceUrl(prefix)}`)

        // ── THE ADMIN SEED ───────────────────────────────────────────────────
        // The BFF's boot pipeline ensures a default admin when the policy allows it.
        // Forwarded so the account the operator created in the wizard is the one that
        // exists, rather than the schema default.
        const adminKeys = [
            'DEFAULT_ADMIN_EMAIL',
            'DEFAULT_ADMIN_PASSWORD',
            'ADMIN_BOOTSTRAP',
        ] as const satisfies readonly EnvKey[]
        for (const name of adminKeys) {
            // All three are optional STRINGS in this app's schema, so the only two
            // states are "set" and "absent" — an empty string is not a third.
            const value = this.env.get(name)
            if (value !== undefined && value.length > 0)
                env.push(`${name}=${value}`)
        }

        // ── THE IMAGE TAGS THE PLATFORM'S SUPERVISORS SCHEDULE ───────────────
        // The orchestrator runs the supervisors (`BootstrapModule` imports both the
        // platform and database supervisor modules), and they build
        // their service specs from THESE tags. A swarm task inherits nothing from the
        // compose project, so an unset tag falls back to the supervisor's own default
        // — which is `:latest`, and no dev producer tags that. The failure is a pull
        // rejection that looks like a private-registry problem:
        //
        //   deployer-managed-web  Rejected: "pull access denied for deployer-web,
        //                         repository does not exist or may require 'docker login'"
        //
        // The image existed as `deployer-web:dev` the whole time (built by
        // `build-web`), and the service was created asking for `deployer-web:latest`.
        // Measured on a live run: forwarding this one value took the service from
        // `Rejected` to running.
        //
        // Forwarded generically so a new supervised image needs no code change here.
        const imageKeys = [
            'MANAGED_WEB_APP_IMAGE',
            'DEPLOYER_TRAEFIK_IMAGE',
            'DEPLOYER_REDIS_IMAGE',
            'DEPLOYER_DIRECT_PROXY_IMAGE',
            'NODE_AGENT_IMAGE',
        ] as const satisfies readonly EnvKey[]
        for (const name of imageKeys) {
            const value = this.env.get(name)
            if (value !== undefined && value.length > 0)
                env.push(`${name}=${value}`)
        }

        // ── THE BACKGROUND CREDENTIAL AND THE BACKUP POLICY ──────────────────
        // C04: the BFF's scheduled platform backup is a background fiber with no
        // AsyncLocalStorage session, so its only identity is the background key.
        // The maintenance worker runs the same background workflows, so it gets
        // the key too. The runtime is the only actor that writes platform archives,
        // so the destination/encryption policy and the reachable database network
        // must reach IT. A swarm task inherits nothing from the compose project.
        if (
            app.name === this.serviceName('bff') ||
            app.workerScope === 'maintenance'
        ) {
            const backgroundKey =
                process.env.OBSERVABILITY_BACKGROUND_API_KEY?.trim()
            if (backgroundKey !== undefined && backgroundKey !== '') {
                env.push(`OBSERVABILITY_BACKGROUND_API_KEY=${backgroundKey}`)
            }
        }
        if (
            app.name === this.serviceName('runtime') ||
            app.workerScope === 'execution'
        ) {
            const backupKeys = [
                'BACKUP_S3_ENDPOINT',
                'BACKUP_S3_REGION',
                'BACKUP_S3_BUCKET',
                'BACKUP_S3_ACCESS_KEY_ID',
                'BACKUP_S3_SECRET_ACCESS_KEY',
                'BACKUP_S3_SESSION_TOKEN',
                'BACKUP_S3_PREFIX',
                'BACKUP_S3_FORCE_PATH_STYLE',
                'BACKUP_S3_SECONDARY_ENDPOINT',
                'BACKUP_S3_SECONDARY_REGION',
                'BACKUP_S3_SECONDARY_BUCKET',
                'BACKUP_S3_SECONDARY_ACCESS_KEY_ID',
                'BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY',
                'BACKUP_S3_SECONDARY_SESSION_TOKEN',
                'BACKUP_S3_SECONDARY_PREFIX',
                'BACKUP_S3_SECONDARY_FORCE_PATH_STYLE',
                'BACKUP_ENCRYPTION_KEY',
                'BACKUP_ENCRYPTION_KDF_SECRET',
                'BACKUP_ENCRYPTION_KEYS',
                'BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION',
                'PLATFORM_DB_BACKUP_KEEP',
            ] as const
            for (const name of backupKeys) {
                const value = process.env[name]?.trim()
                if (value !== undefined && value !== '') {
                    env.push(`${name}=${value}`)
                }
            }
            // The swarm database is the overlay, not the compose bridge.
            env.push(`PLATFORM_DB_BACKUP_NETWORK=${this.platformNetworkName()}`)
            // The stored schedule is the one scheduler; leave the runtime's
            // environment-first loop disabled so two dumps are not taken.
            env.push('PLATFORM_DB_BACKUP_INTERVAL_SECONDS=0')
            env.push('PLATFORM_DB_BACKUP_DRILL_AFTER=false')
        }

        // ── WHETHER THE DASHBOARD IS A SUPERVISED SERVICE AT ALL ─────────────
        // Both flags travel TOGETHER, because they are two halves of one decision and
        // the BFF reads them in a fixed order:
        //
        //   EXTERNAL is checked FIRST and short-circuits: truthy → return null
        //   ENABLED  is only consulted when EXTERNAL is falsy
        //
        // Forwarding ENABLED alone therefore did nothing. The BFF's env schema defaults
        // `MANAGED_WEB_APP_EXTERNAL` to TRUE (the safe default for every other profile,
        // where compose really does own the dashboard), so a supervised run forwarded
        // `MANAGED_WEB_APP_ENABLED=true`, `resolveWebTarget()` short-circuited on the
        // unforwarded EXTERNAL default, and returned null. The supervisor still created
        // `deployer-managed-web` (it reads ENABLED, which did arrive), so the service
        // sat at 1/1 while the ingress had NO `dynamic-web.yml` and
        // `web.<host>` returned a bare 000/502.
        //
        // Measured on a live run: `docker service inspect svc-bff` showed
        // `MANAGED_WEB_APP_ENABLED=true` and no EXTERNAL entry at all.
        //
        // The operator's answer in the wizard wins over the deployment's env default: forwarding
        // only the env value would silently discard the choice made on screen. `managed` also
        // sets EXTERNAL=false, because EXTERNAL short-circuits ENABLED (above). The answer
        // arrives in the provision request, since the wizard's payload lives in setup.
        if (managedWeb !== null) {
            env.push(`MANAGED_WEB_APP_ENABLED=${managedWeb ? 'true' : 'false'}`)
            if (managedWeb) env.push('MANAGED_WEB_APP_EXTERNAL=false')
            else
                env.push(
                    `MANAGED_WEB_APP_EXTERNAL=${String(this.env.get('MANAGED_WEB_APP_EXTERNAL'))}`
                )
        } else {
            // Both flags have defaults in the shared schema, so "the deployment's
            // answer" is always a real value to forward.
            env.push(
                `MANAGED_WEB_APP_ENABLED=${String(this.env.get('MANAGED_WEB_APP_ENABLED'))}`
            )
            env.push(
                `MANAGED_WEB_APP_EXTERNAL=${String(this.env.get('MANAGED_WEB_APP_EXTERNAL'))}`
            )
        }

        // ── HA, SSE FAN-OUT AND THE SHARED LIMITER ───────────────────────────
        // These are the SAME decisions this provisioner just used for `replicas`, forwarded so an app can wire its
        // own half. They are read from `process.env` directly because the shared `apiEnvSchema` does not declare
        // them yet (B05 integration note): inventing a schema key here would make this app's boot fail on a flag it
        // only forwards.
        //
        // Only non-empty values travel. An absent flag keeps each app's own default, which is the single-node answer:
        // no HA, local SSE fan-out, process-local limiter. `RATE_LIMIT_STORE=redis` is sent ONLY with a URL, so a
        // deployment cannot tell its apps to use a shared limiter it never configured.
        const haFlag = process.env.DEPLOYER_TIER_HA?.trim()
        if (haFlag !== undefined && haFlag !== '')
            env.push(`DEPLOYER_TIER_HA=${haFlag}`)
        const sseFanout = process.env.DEPLOYER_SSE_FANOUT?.trim()
        if (sseFanout !== undefined && sseFanout !== '')
            env.push(`DEPLOYER_SSE_FANOUT=${sseFanout}`)
        // The operator's limiter URL wins over a generic `REDIS_URL`; both name the same Redis the SSE fan-out uses.
        const preferredRedisUrl =
            process.env.DEPLOYER_RATE_LIMIT_REDIS_URL?.trim() ?? ''
        const fallbackRedisUrl = process.env.REDIS_URL?.trim() ?? ''
        const redisUrl =
            preferredRedisUrl !== '' ? preferredRedisUrl : fallbackRedisUrl
        if (redisUrl !== '') {
            env.push(`REDIS_URL=${redisUrl}`)
            env.push(`RATE_LIMIT_STORE=redis`)
        }

        return env
    }

    /**
     * Volumes every app in the tier needs.
     *
     * All scheduled tier apps are projection-enabled: each gets its OWN per-app
     * projection volume read-only instead of the shared SQLite file at `/app/data`.
     * The orchestrator is the one documented phase-4 exception (setup writer,
     * compose-run and not scheduler-scheduled; no scheduled app gets `/app/data`).
     */
    private appMounts(bareAppName: string): {
        type: 'volume' | 'bind'
        source: string
        target: string
        readOnly: boolean
    }[] {
        return [
            ...(LOCAL_DB_APPS.has(bareAppName)
                ? [
                      {
                          type: 'volume' as const,
                          source: this.env.get('NODE_LOCAL_DB_VOLUME'),
                          target: '/app/data',
                          readOnly: false,
                      },
                  ]
                : []),
            ...(PROJECTION_ENABLED_APPS.has(bareAppName)
                ? [
                      {
                          type: 'volume' as const,
                          source: projectionVolumeName(bareAppName),
                          target: PROJECTION_TIER_DIR,
                          readOnly: true,
                      },
                  ]
                : []),
            {
                type: 'volume',
                source: this.traefikConfigVolumeName(),
                target: '/app/traefik-configs',
                readOnly: false,
            },
            {
                type: 'volume',
                source: NODE_AGENT_RUN_VOLUME,
                target: NODE_AGENT_RUN_DIR,
                readOnly: false,
            },
            // The admin door, on its own volume: only the apps in `ADMIN_DOOR_APPS` get it. The socket inside is 0600,
            // so the two agree about who may open it.
            ...(ADMIN_DOOR_APPS.has(bareAppName)
                ? [
                      {
                          type: 'volume' as const,
                          source: NODE_AGENT_ADMIN_VOLUME,
                          target: NODE_AGENT_ADMIN_RUN_DIR,
                          readOnly: false,
                      },
                  ]
                : []),
            // ── THE ENGINE SOCKET (`ARCH-060`) ───────────────────────────────
            // Only the apps that actually drive the daemon get it: `svc-runtime` owns containers, images and
            // deployments, the BFF serves the setup wizard's provisioning calls, and `svc-fleet` streams
            // swarm events and takes part in the leadership election. Every other service — identity, project, health —
            // answers HTTP and needs nothing from the engine, so an RCE there is not host root. The socket is a bind
            // mount, so a swarm task never inherits it from the node it lands on.
            ...(this.dockerSocketApps().has(this.serviceName(bareAppName))
                ? [
                      {
                          type: 'bind' as const,
                          source: '/var/run/docker.sock',
                          target: '/var/run/docker.sock',
                          readOnly: false,
                      },
                  ]
                : []),
        ]
    }

    /**
     * The tier apps that hold the engine socket, qualified by this deployment's prefix (`ARCH-060`).
     *
     * Kept beside `ADMIN_DOOR_APPS` and read by `appMounts`: the two are the same idea (which app may open which door),
     * and a name added to one without the other is the mistake this shape makes visible.
     */
    private dockerSocketApps(): ReadonlySet<string> {
        return new Set(
            ['runtime', 'bff', 'fleet'].map((name) => this.serviceName(name))
        )
    }

    /** The overlay every tier app joins — the swarm-scoped counterpart of the bridge. */
    private platformNetworkName(): string {
        return platformOverlayForPrefix(this.env.get('DEPLOYER_PREFIX'))
    }

    private async ensureOverlay(overlay: string): Promise<void> {
        await runPromiseUnwrapped(
            this.docker.networks.ensureOverlay({
                name: overlay,
                driver: 'overlay',
                attachable: true,
                ingress: false,
                enableIpv6: false,
                labels: {
                    'deployer.managed': 'true',
                    'deployer.platform': 'true',
                },
            })
        )
    }

    /** Mirrors `HostnameService`: `api.deployer.localhost`, or `api.<prefix>.deployer.localhost`. */
    private publicOrigin(
        host: 'api' | 'web' | 'setup',
        prefix: string
    ): string {
        const suffix =
            prefix === ''
                ? 'deployer.localhost'
                : `${prefix}.deployer.localhost`
        return `http://${host}.${suffix}`
    }

    /**
     * The managed web app's address inside the platform network: the swarm service name, which is
     * also its DNS name on the overlay (`ManagedWebSupervisorService` names it the same way).
     */
    private managedWebServiceUrl(prefix: string): string {
        const name =
            prefix === ''
                ? 'deployer-managed-web'
                : `deployer-managed-web-${prefix}`
        return `http://${name}:3000`
    }

    private authBaseDomain(prefix: string): string {
        return prefix === ''
            ? '.deployer.localhost'
            : `.${prefix}.deployer.localhost`
    }

    /** The ingress config volume: what the API writes and Traefik reads. */
    private traefikConfigVolumeName(): string {
        // Schema default guarantees a non-empty value, so no fallback branch is
        // reachable — composing one would be dead code pretending to be defensive.
        return this.env.get('TRAEFIK_CONFIG_VOLUME')
    }
}

/**
 * Whether a scheduled app's bare name is one of the DB-backed services.
 *
 * The name arrives as a plain string; `DB_SERVICES` is the typed catalog, so
 * this is the one narrowing point. A name outside the catalog gets no database
 * environment rather than a guessed one.
 */
const isDbService = (name: string): name is DbService =>
    DB_SERVICES.some((service) => service === name)

/**
 * A version the deployment names, or null when it names none.
 *
 * An empty (or blank) value is the same as absent: compose renders `${VAR:-}` as an
 * empty string, and an empty `DEPLOYER_VERSION` would make an app report a version it
 * does not have. Trimmed, because a trailing newline is not part of a version either.
 */
function versionOf(raw: string | undefined): string | null {
    const value = raw?.trim() ?? ''
    return value === '' ? null : value
}

/**
 * The host in an address, or null when there is none to read: a URL the platform cannot parse is the same as no
 * address, never a reason to fail onboarding.
 */
function hostOf(address: string | undefined): string | null {
    if (address === undefined || address === '') return null
    try {
        return new URL(address).hostname
    } catch {
        return null
    }
}

/** The tag: what a module provides and a consumer asks for (`ServicesTierProvisioner["Service"]` is its type). */
export class ServicesTierProvisioner extends Context.Service<
    ServicesTierProvisioner,
    ServicesTierProvisionerImpl
>()('orchestrator/ServicesTierProvisioner') {
    static readonly live = ServicesTierProvisionerImpl
}
