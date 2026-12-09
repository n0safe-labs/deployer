/**
 * Runtime Runner Options Schema — SSOT for per-runner execution options.
 *
 * DISCRIMINATED UNION on `runner`: every runner kind has its exact member
 * type — you can no longer set `dockerfile` AND `railpack` on the same
 * object. Shared "execution-level" fields (containerName, networkMode,
 * convergence, health-gate, startupCommand) exist on EVERY member so
 * cross-runner consumers can read them without narrowing; runner-specific
 * nested options exist ONLY on their own member.
 *
 * Shared by the providers module (checkout contexts), the deployment queue
 * processor and the deployment execution workflow.
 */
import z from 'zod/v4'

import {
    autoscalingPolicySchema,
    autoSleepPolicySchema,
    runnerNetworkModeSchema,
} from '@deployer/contracts-common'
import { supplyChainPolicySchema } from '../security-scan.schema'

export {
    autoscalingPolicySchema,
    autoSleepApplyToSchema,
    autoSleepScheduleSchema,
    type AutoscalingPolicy,
    type AutoSleepApplyTo,
    type AutoSleepSchedule,
} from '@deployer/contracts-common'
import {
    serviceConfigFileSchema,
    serviceSidecarSchema,
} from '../service/pod.schema'
import {
    servicePortMappingSchema,
    serviceProcessSchema,
} from '../service/process.schema'

// ─── Deployment strategy ──────────────────────────────────────────────────

/**
 * How a rollout replaces the running workload. The mode selects the sequence;
 * the numbers are the knobs each sequence actually reads, so a saved strategy
 * can be tuned without a new runner:
 *
 *  - `recreate`     — stop the old containers first (downtime, fastest to settle).
 *  - `rolling`      — start the new containers first; one old container stays
 *                     until the new one is healthy (the safe default).
 *  - `blue-green`   — start the new version beside the old, verify it, keep both
 *                     live for `drainSeconds`, then retire the old one.
 *  - `canary`       — start the new version, verify it, hold both live for
 *                     `canaryPauseSeconds` (the observation window), then retire
 *                     the old one.
 *
 * `progressDeadlineSeconds` bounds the whole replacement; exceeding it fails the
 * release and removes what the attempt created. `maxUnavailable`/`maxSurge` are
 * accepted for scheduler-backed runners that can express them (a single-container
 * runner reads `maxUnavailable = 0` as "never stop the old one first").
 */
export const deploymentStrategyModeSchema = z.enum([
    'rolling',
    'recreate',
    'blue-green',
    'canary',
])
export type DeploymentStrategyMode = z.infer<
    typeof deploymentStrategyModeSchema
>

export const deploymentStrategyOptionsSchema = z
    .object({
        mode: deploymentStrategyModeSchema,
        progressDeadlineSeconds: z.number().int().positive().optional(),
        drainSeconds: z.number().int().nonnegative().optional(),
        canaryPauseSeconds: z.number().int().nonnegative().optional(),
        /**
         * The share of traffic the NEW version receives while both versions are
         * live (1-99). Absent uses the runner's default: 10 for canary, 100 for
         * blue-green. The old version receives the remainder.
         */
        canaryWeight: z.number().int().min(1).max(99).optional(),
        /**
         * The explicit canary ramp. An empty/absent list uses the runner's
         * 10 → 25 → 50 → 100 sequence. Weights must climb, and the runner appends
         * a final 100 step when the list stops short, so a release always reaches
         * the new version.
         */
        canarySteps: z
            .array(
                z
                    .object({
                        weight: z.number().int().min(1).max(100),
                        pauseSeconds: z.number().int().nonnegative().optional(),
                    })
                    .strict()
            )
            .min(1)
            .max(10)
            .optional(),
        maxUnavailable: z.number().int().nonnegative().optional(),
        maxSurge: z.number().int().nonnegative().optional(),
    })
    .strict()
export type DeploymentStrategyOptions = z.infer<
    typeof deploymentStrategyOptionsSchema
>

// ─── Execution-level fields shared by every runner kind ────────────────────

const executionLevelOptionsShape = {
    containerName: z.string().min(1).optional(),
    networkMode: runnerNetworkModeSchema.optional(),
    /**
     * Replica count the runner must converge the workload to (DEPLOY-060). Only
     * a scheduler-backed runner (swarm) can honour >1; a single-container runner
     * ignores it. 0 is legal: "scaled to zero" is a state, not an error.
     */
    replicas: z.number().int().min(0).optional(),
    cpuShares: z.number().positive().optional(),
    memoryLimitBytes: z.number().positive().optional(),
    /**
     * PROJ-042: what the scheduler may RESERVE, when it differs from the cap
     * above. Absent = the limit is also the reservation (CLUSTER-039), which is
     * what every service did before this field existed.
     */
    cpuReservationShares: z.number().positive().optional(),
    memoryReservationBytes: z.number().positive().optional(),
    /**
     * PROJ-042: what the engine does with an exited task, and the cap that parks
     * a crash loop. Absent = the runner's own default.
     */
    restartPolicy: z.enum(['none', 'on-failure', 'any']).optional(),
    restartMaxAttempts: z.number().int().nonnegative().optional(),
    restartDelaySeconds: z.number().nonnegative().optional(),
    /** PROJ-042: how long a task may take to shut down before it is killed. */
    stopGraceSeconds: z.number().int().nonnegative().optional(),
    /**
     * How a scheduler-backed runner replaces tasks (swarm updateConfig). Absent = the
     * runner's safe default (start-first, one at a time, rollback on failure).
     */
    updateParallelism: z.number().int().positive().optional(),
    updateDelayMs: z.number().int().nonnegative().optional(),
    updateOrder: z.enum(['start-first', 'stop-first']).optional(),
    updateFailureAction: z.enum(['rollback', 'pause', 'continue']).optional(),
    updateMonitorMs: z.number().int().nonnegative().optional(),
    updateMaxFailureRatio: z.number().min(0).max(1).optional(),
    healthCheckUrl: z.string().min(1).optional(),
    healthCheckMaxRetries: z.number().int().positive().optional(),
    healthCheckRetryIntervalMs: z.number().int().positive().optional(),
    traefikSyncMaxAttempts: z.number().int().positive().optional(),
    convergenceRetryBaseDelayMs: z.number().int().positive().optional(),
    startupCommand: z.string().min(1).optional(),
    /**
     * The resolved rollout strategy (environment override already applied). Every
     * runner receives it; a runner that cannot express a mode says so instead of
     * silently behaving like 'rolling'.
     */
    deploymentStrategy: deploymentStrategyOptionsSchema.optional(),
    /**
     * The resolved scale-to-zero policy (environment override already applied).
     * Absent means the preview sweeper's platform default; an explicit
     * `enabled: false` keeps the workload warm.
     */
    autoSleep: autoSleepPolicySchema.optional(),
    /**
     * The resolved horizontal autoscaling policy. Sealed so a replayed release
     * carries the same bounds; only the swarm runner can honour it.
     */
    autoscaling: autoscalingPolicySchema.optional(),
    /**
     * PROJ-048: extra container ports and host-port mappings the runner must
     * publish (one entry per published port, validated unique upstream).
     */
    portMappings: z.array(servicePortMappingSchema).optional(),
    /**
     * PROJ-048: the process roles of a multi-process service. The primary
     * (`web`) process is the routed/health-checked one; workers run alongside it
     * from the same build.
     */
    processes: z.array(serviceProcessSchema).optional(),
    /**
     * POD: containers started beside the primary one. Only `docker_compose`
     * honours them; every single-container runner refuses the service.
     */
    sidecars: z.array(serviceSidecarSchema).optional(),
    /**
     * POD: files materialized per deployment and bind-mounted read-only at
     * their target. Only `docker_compose` honours them.
     */
    configFiles: z.array(serviceConfigFileSchema).optional(),
    /**
     * User-declared mounts. Named volumes and host paths are both carried; the runner decides
     * how (swarm mounts are volume-first, docker gets HostConfig.Mounts).
     */
    /** Scheduler placement, as swarm constraint strings plus a spread strategy. */
    placement: z
        .object({
            constraints: z.array(z.string().min(1)),
            strategy: z.enum(['spread', 'none']).optional(),
            /** Regions the workload may run in; empty keeps the legacy plan. */
            regions: z.array(z.string().min(1)).optional(),
            /** Multi-region placement is refused unless this is true. */
            allowCrossRegionFailover: z.boolean().optional(),
        })
        .optional(),
    mounts: z
        .array(
            z.object({
                type: z.enum(['volume', 'bind', 'tmpfs']),
                source: z.string().min(1),
                target: z.string().min(1),
                readOnly: z.boolean().optional(),
            })
        )
        .optional(),
    /**
     * C10: the supply-chain gate sealed into the plan. The builder verifies the
     * image and persists its SBOM after the build, before the runner starts it.
     */
    supplyChain: supplyChainPolicySchema.optional(),
} as const

// ─── Runner-specific nested options (one per runner kind) ──────────────────

const dockerfileAdvancedSchema = z
    .object({
        containerName: z.string().min(1).optional(),
    })
    .strict()

const dockerComposeAdvancedSchema = z
    .object({
        containerName: z.string().min(1).optional(),
        networkMode: runnerNetworkModeSchema.optional(),
        /**
         * The compose file inside the checkout. Absent keeps Docker's candidate
         * order (`docker-compose.yml`, `compose.yml`, …).
         */
        composeFile: z.string().min(1).optional(),
        /** Compose profiles activated for the build and the realized stack. */
        profiles: z.array(z.string().min(1)).min(1).optional(),
    })
    .strict()

const nixpacksAdvancedSchema = z
    .object({
        cpuShares: z.number().positive().optional(),
    })
    .strict()

const buildpackAdvancedSchema = z
    .object({
        memoryLimitBytes: z.number().positive().optional(),
        builder: z.string().min(1).optional(),
    })
    .strict()

const railpackAdvancedSchema = z
    .object({
        healthCheckUrl: z.string().min(1).optional(),
        startupCommand: z.string().min(1).optional(),
    })
    .strict()

/**
 * `Cache-Control` for the two classes of response a static site serves. Other
 * response headers stay in `headers`; this exists because the nginx `add_header`
 * inheritance rule makes a path-specific cache header awkward to express there.
 */
const staticCacheControlSchema = z
    .object({
        /**
         * Sent for HTML and every file outside `/assets/`. Absent sends no
         * `Cache-Control` (the browser's default heuristic applies).
         */
        default: z.string().min(1).optional(),
        /**
         * Sent for files under `/assets/`. Absent keeps the platform default,
         * a one-year immutable cache for hashed assets.
         */
        assets: z.string().min(1).optional(),
    })
    .strict()

const staticSiteAdvancedSchema = z
    .object({
        /** Shell command that produces the publish directory. */
        buildCommand: z.string().min(1).optional(),
        /** Directory the build writes, relative to the context. Defaults to `dist`. */
        outputDir: z.string().min(1).optional(),
        /**
         * Directory index document. Defaults to `index.html`. It is also the
         * document unknown paths receive while `spaFallback` is on.
         */
        indexFile: z.string().min(1).optional(),
        /** File in the publish directory served for a 404 (e.g. `404.html`). */
        errorPage: z.string().min(1).optional(),
        /** Toolchain image the build command runs in. Defaults to `node:22-alpine`. */
        buildImage: z.string().min(1).optional(),
        /**
         * Serve `indexFile` for paths with no matching file, so client-side
         * routes survive a reload. Defaults to true. When false, an unknown
         * path is a 404 and `errorPage` is served when one is configured.
         */
        spaFallback: z.boolean().optional(),
        /**
         * Canonical trailing slash. `always` redirects extensionless paths to
         * their slash form, `never` strips it, `ignore` (default) adds no
         * rewrite and leaves nginx's normal directory redirect alone.
         */
        trailingSlash: z.enum(['always', 'never', 'ignore']).optional(),
        /**
         * Serve `/about` from `/about.html`. Defaults to false. Directory
         * indexes (`/about/` → `/about/index.html`) always work.
         */
        cleanUrls: z.boolean().optional(),
        /** Cache-Control for the default and `/assets/` response classes. */
        cacheControl: staticCacheControlSchema.optional(),
        /** Global response headers, e.g. `{ "X-Frame-Options": "DENY" }`. */
        headers: z.record(z.string().min(1), z.string()).optional(),
        /** Exact-path redirects served before the SPA fallback. */
        redirects: z
            .array(
                z
                    .object({
                        from: z.string().min(1),
                        to: z.string().min(1),
                        status: z
                            .union([
                                z.literal(301),
                                z.literal(302),
                                z.literal(307),
                                z.literal(308),
                            ])
                            .default(301),
                    })
                    .strict()
            )
            .max(50)
            .optional(),
    })
    .strict()

const swarmAdvancedSchema = z
    .object({
        /**
         * Traefik converges from swarm service labels, so a host-port publish is not
         * used; present only so an operator can name the service explicitly.
         */
        containerName: z.string().min(1).optional(),
    })
    .strict()

const kubernetesAutoscalingSchema = z
    .object({
        minReplicas: z.number().int().min(0).optional(),
        maxReplicas: z.number().int().min(1).optional(),
        targetCpuUtilization: z.number().int().min(1).max(100).optional(),
    })
    .strict()

const kubernetesIngressSchema = z
    .object({
        host: z.string().min(1).optional(),
        className: z.string().min(1).optional(),
        tlsSecretName: z.string().min(1).optional(),
        scheme: z.enum(['http', 'https']).optional(),
    })
    .strict()

const kubernetesGatewaySchema = z
    .object({
        name: z.string().min(1).optional(),
        namespace: z.string().min(1).optional(),
        host: z.string().min(1).optional(),
    })
    .strict()

const kubernetesStorageSchema = z
    .object({
        name: z.string().min(1),
        size: z.string().min(1),
        storageClassName: z.string().min(1).optional(),
        mountPath: z.string().min(1),
    })
    .strict()

const kubernetesAdvancedSchema = z
    .object({
        /** Target namespace; `KUBERNETES_NAMESPACE` wins when both are set. */
        namespace: z.string().min(1).optional(),
        /** Deployment/Service name; absent derives a stable name from service + environment. */
        deploymentName: z.string().min(1).optional(),
        /** ServiceAccount the pod runs as. */
        serviceAccountName: z.string().min(1).optional(),
        /** Registry row to use; absent keeps the env BYO path. */
        clusterId: z.uuid().optional(),
        ingress: kubernetesIngressSchema.optional(),
        gateway: kubernetesGatewaySchema.optional(),
        storage: z.array(kubernetesStorageSchema).max(20).optional(),
        storageClass: z.string().min(1).optional(),
        secretRefs: z.array(z.string().min(1)).max(20).optional(),
        autoscaling: kubernetesAutoscalingSchema.optional(),
    })
    .strict()

const nomadAdvancedSchema = z
    .object({
        /** Stable Nomad job id; absent derives one from service + environment. */
        jobName: z.string().min(1).optional(),
        /** Nomad datacenter; absent uses `NOMAD_DATACENTER`, then `dc1`. */
        datacenter: z.string().min(1).optional(),
        /** Nomad namespace; absent uses `NOMAD_NAMESPACE`, then Nomad's `default`. */
        nomadNamespace: z.string().min(1).optional(),
    })
    .strict()

// ─── Union members — one per runner kind (plain objects, NO .extend()) ─────

export const dockerRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('docker'),
        ...executionLevelOptionsShape,
    })
    .strict()

export const dockerfileRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('dockerfile'),
        ...executionLevelOptionsShape,
        dockerfile: dockerfileAdvancedSchema.optional(),
    })
    .strict()

export const dockerComposeRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('docker_compose'),
        ...executionLevelOptionsShape,
        dockerCompose: dockerComposeAdvancedSchema.optional(),
    })
    .strict()

export const nixpacksRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('nixpacks'),
        ...executionLevelOptionsShape,
        nixpacks: nixpacksAdvancedSchema.optional(),
    })
    .strict()

export const buildpackRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('buildpack'),
        ...executionLevelOptionsShape,
        buildpack: buildpackAdvancedSchema.optional(),
    })
    .strict()

export const railpackRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('railpack'),
        ...executionLevelOptionsShape,
        railpack: railpackAdvancedSchema.optional(),
    })
    .strict()

export const staticRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('static'),
        ...executionLevelOptionsShape,
        staticSite: staticSiteAdvancedSchema.optional(),
    })
    .strict()

export const swarmRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('swarm'),
        ...executionLevelOptionsShape,
        swarm: swarmAdvancedSchema.optional(),
    })
    .strict()

export const kubernetesRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('kubernetes'),
        ...executionLevelOptionsShape,
        kubernetes: kubernetesAdvancedSchema.optional(),
    })
    .strict()

export const nomadRuntimeRunnerOptionsSchema = z
    .object({
        runner: z.literal('nomad'),
        ...executionLevelOptionsShape,
        nomad: nomadAdvancedSchema.optional(),
    })
    .strict()

// ─── The discriminated union — SSOT dispatch type ──────────────────────────

export const runtimeRunnerOptionsSchema = z.discriminatedUnion('runner', [
    dockerRuntimeRunnerOptionsSchema,
    dockerfileRuntimeRunnerOptionsSchema,
    dockerComposeRuntimeRunnerOptionsSchema,
    nixpacksRuntimeRunnerOptionsSchema,
    buildpackRuntimeRunnerOptionsSchema,
    railpackRuntimeRunnerOptionsSchema,
    staticRuntimeRunnerOptionsSchema,
    swarmRuntimeRunnerOptionsSchema,
    kubernetesRuntimeRunnerOptionsSchema,
    nomadRuntimeRunnerOptionsSchema,
])

export type RuntimeRunnerOptions = z.infer<typeof runtimeRunnerOptionsSchema>

export const RUNTIME_RUNNER_KINDS = [
    'docker',
    'dockerfile',
    'docker_compose',
    'nixpacks',
    'buildpack',
    'railpack',
    'static',
    'swarm',
    'kubernetes',
    'nomad',
] as const
export type RuntimeRunnerKind = (typeof RUNTIME_RUNNER_KINDS)[number]

/**
 * Resolve a loose runner-kind string into a valid kind, defaulting to
 * "docker" (the base runner) when the value is empty or unknown.
 */
export function resolveRuntimeRunnerKind(
    value: string | null | undefined
): RuntimeRunnerKind {
    const normalized = (value ?? '').trim().toLowerCase() as RuntimeRunnerKind
    return (RUNTIME_RUNNER_KINDS as readonly string[]).includes(normalized)
        ? normalized
        : 'docker'
}
