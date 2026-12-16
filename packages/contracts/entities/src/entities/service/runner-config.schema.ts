import z from 'zod/v4'

import {
    autoscalingPolicySchema,
    autoSleepPolicySchema,
    perEnvironmentAutoSleepSchema,
    perEnvironmentStrategySchema,
    runnerNetworkModeSchema,
    serviceRunnerStrategySchema,
} from '@deployer/contracts-common'

import { serviceVolumeSchema } from '../configuration/service-volume.schema'
import { securityScanPolicySchema } from '../security-scan.schema'

import { imageAutoUpdatePolicySchema } from './image-auto-update.schema'
import { mockServiceConfigSchema } from './mock-config.schema'

/**
 * FEAT-045: the scheduler knobs the runtime already reads from `builderConfig`
 * (`parsePlacement`/`updateConfig` in `deployment-request-resolution.ts`).
 *
 * They are validated here because this schema is the write gate for a saved
 * `builderConfig`; without them the strict runner objects below would refuse a
 * row the BFF can produce. The bounds match the save contract in
 * `packages/contracts/bff/modules/service-runtime.ts`.
 *
 * Declared before the runner objects: a `const` used in their initializers
 * would throw a temporal-dead-zone error, not a validation error.
 */
const advancedPlacementSchema = z
    .object({
        /** Swarm constraint strings, e.g. `node.labels.zone == eu-west`. */
        constraints: z.array(z.string().min(1).max(300)).max(20),
        strategy: z.enum(['spread', 'none']).optional(),
    })
    .strict()

/**
 * Build-time resource limits saved on the service (`builderConfig.buildResources`).
 * Timeout is bounded to 1 minute..2 hours; memory has a 256 MiB floor. Unknown keys
 * are refused like every other runner-config object.
 */
const buildResourcesSchema = z
    .object({
        timeoutSeconds: z.int().min(60).max(7200).optional(),
        cpuCores: z.number().positive().optional(),
        memoryMiB: z.int().min(256).optional(),
    })
    .strict()

/** `swarm updateConfig`: every key falls back to the engine default when absent. */
const advancedUpdateConfigSchema = z
    .object({
        parallelism: z.int().min(1).max(100).optional(),
        delayMs: z.int().min(0).max(3_600_000).optional(),
        monitorMs: z.int().min(0).max(3_600_000).optional(),
        order: z.enum(['stop-first', 'start-first']).optional(),
        failureAction: z.enum(['pause', 'continue', 'rollback']).optional(),
        maxFailureRatio: z.number().min(0).max(1).optional(),
    })
    .strict()

/**
 * COMPOSE STACK — one service that manages a docker-compose stack as a
 * SINGLE unit. `docker compose up/down/logs` run against the whole stack;
 * there is no per-service lifecycle control (that's the `sub-services`
 * orchestrator). The service can still reference individual services from
 * the compose file (image/env updates), but it deploys as one unit.
 *
 * Dokploy-style: `appName` is the compose project name; the stack is the
 * unit of deploy/rollback/logs.
 */
export const composeStackRunnerConfigSchema = z
    .object({
        strategy: serviceRunnerStrategySchema,
        strategyOptions: z
            .object({
                progressDeadlineSeconds: z.int().positive().optional(),
                drainSeconds: z.int().nonnegative().optional(),
                canaryPauseSeconds: z.int().nonnegative().optional(),
                canaryWeight: z.int().min(1).max(99).optional(),
                maxUnavailable: z.int().nonnegative().optional(),
                maxSurge: z.int().nonnegative().optional(),
            })
            .strict()
            .optional(),
        environmentStrategies: perEnvironmentStrategySchema.optional(),
        /** FEAT-067: gate the built image on its vulnerabilities before it runs. */
        securityScan: securityScanPolicySchema.optional(),
        /**
         * FEAT-069: per-service image auto-update. Stored for every runner so a
         * hand edit is never a validation failure; the runtime only acts on a
         * prebuilt image source and reports anything else `unsupported`.
         */
        autoUpdate: imageAutoUpdatePolicySchema.optional(),
        /** Build timeout/CPU/memory metadata applied on the next build. */
        buildResources: buildResourcesSchema.optional(),
        networkMode: runnerNetworkModeSchema,
        gracefulShutdownSeconds: z.int().min(0),
        /** FEAT-045: where the scheduler may place the stack's tasks. */
        placement: advancedPlacementSchema.optional(),
        /** FEAT-045: how the swarm replaces the stack's tasks. */
        updateConfig: advancedUpdateConfigSchema.optional(),
        /**
         * Service-level horizontal autoscaling. The runtime only enforces it on
         * an active swarm; this runner keeps the saved policy and reports it
         * unsupported.
         */
        autoscaling: autoscalingPolicySchema.optional(),
        /** Compose project name (docker compose -p). */
        appName: z.string().min(1).optional(),
        /** Path to the compose file inside the repository. */
        composeFile: z.string().min(1).optional(),
        /** Raw compose content when pasted (no repo file). */
        composeContent: z.string().optional(),
        /** Compose profiles activated on deploy. */
        profiles: z.array(z.string()).default([]),
        /** Env file values / environment overrides passed to the stack. */
        environment: z.record(z.string(), z.string()).default({}),
        /** Individual services declared in the compose file (read-only refs). */
        declaredServices: z
            .array(
                z.object({
                    name: z.string(),
                    image: z.string().optional(),
                    ports: z.array(z.string()).default([]),
                })
            )
            .default([]),
    })
    .strict()

/**
 * PROJ-046 / DEPLOY-054: the release-phase command is a shell string the operator
 * owns, executed in a one-shot container from the release image. "Safe" here means
 * storable and loggable: bounded length, no control characters that would break the
 * argv or a log line, and no blank value pretending to be a command. Newlines and
 * tabs stay legal — `sh -lc 'a && b'` is one command, not an injection.
 */
function isSafeReleaseCommand(command: string): boolean {
    if (command.trim().length === 0) return false
    for (const char of command) {
        const code = char.codePointAt(0) ?? 0
        if (!((code >= 32 && code !== 127) || code === 9 || code === 10)) {
            return false
        }
    }
    return true
}

const releaseCommandSchema = z
    .string()
    .min(1)
    .max(4096)
    .refine(isSafeReleaseCommand, {
        message: 'must be one command without control characters',
    })
    .optional()

/**
 * Execution-level fields present on EVERY runner config.
 * `startCommand` is optional — some runners (compose/swarm) declare the
 * process command inside their manifest, not in the service config.
 * Per-runner fields are optional in the ENTITY schema so pre-existing
 * stored configs remain valid; the wizard form enforces completeness.
 */
const executionShape = {
    strategy: serviceRunnerStrategySchema,
    /**
     * An explicit toolchain for a manual service. Detection picks one for a
     * language manifest; this marker lets the operator pin nixpacks, railpack,
     * buildpack or the Dockerfile path.
     */
    builder: z
        .enum(['dockerfile', 'nixpacks', 'railpack', 'buildpack'])
        .optional(),
    /** Numeric knobs of the chosen rollout (see deploymentStrategyOptionsSchema in the runtime). */
    strategyOptions: z
        .object({
            progressDeadlineSeconds: z.int().positive().optional(),
            drainSeconds: z.int().nonnegative().optional(),
            canaryPauseSeconds: z.int().nonnegative().optional(),
            canaryWeight: z.int().min(1).max(99).optional(),
            maxUnavailable: z.int().nonnegative().optional(),
            maxSurge: z.int().nonnegative().optional(),
        })
        .strict()
        .optional(),
    /** Per-environment strategy override; the target environment wins. */
    environmentStrategies: perEnvironmentStrategySchema.optional(),
    /**
     * Scale-to-zero policy. Previews default to sleeping when idle; a service
     * that must stay warm saves `enabled: false`.
     */
    autoSleep: autoSleepPolicySchema.optional(),
    /** Per-environment auto-sleep override; the target environment wins. */
    environmentAutoSleep: perEnvironmentAutoSleepSchema.optional(),
    /**
     * Service-level horizontal autoscaling. The runtime enforces it only on an
     * active swarm; every other runner reports it unsupported.
     */
    autoscaling: autoscalingPolicySchema.optional(),
    startCommand: z.string().optional(),
    args: z.array(z.string()).default([]),
    ports: z.array(z.int().positive()).default([]),
    volumeMounts: z.array(z.string()).default([]),
    /**
     * PROJ-044: persistent storage as a typed contract field. `volumeMounts`
     * stays the legacy string form; both are resolved by one resolver
     * (`resolveSavedServiceVolumes`) so a saved config keeps working. Optional:
     * configs saved before this field exist and must keep parsing.
     */
    volumes: z.array(serviceVolumeSchema).optional(),
    secretRefs: z.array(z.string()).default([]),
    networkMode: runnerNetworkModeSchema,
    gracefulShutdownSeconds: z.int().min(0),
    /** FEAT-045: where the scheduler may place tasks, and how it spreads them. */
    placement: advancedPlacementSchema.optional(),
    /** FEAT-045: how a scheduler-backed runner replaces tasks. */
    updateConfig: advancedUpdateConfigSchema.optional(),
    /**
     * DEPLOY-054 release phase: a command run ONCE in a one-shot container from the
     * deployment image BEFORE the new version is started or routed (migrations). A
     * non-zero exit aborts the attempt and the previous version keeps serving.
     */
    preDeployCommand: releaseCommandSchema,
    /**
     * Data-safety policy: take a durable backup of the service's managed
     * database before the pre-deploy command runs. A failed snapshot aborts the
     * attempt before routing. Off by default; a service without a managed
     * database cannot turn it on usefully and fails loudly.
     */
    preDeploySnapshot: z.boolean().optional(),
    /**
     * Mandatory-migration policy: refuse to route a release when the service
     * configures no pre-deploy command. Off by default so an ordinary web
     * service still deploys without a migration step.
     */
    requirePreDeployMigration: z.boolean().optional(),
    /** DEPLOY-054: runs in a one-shot container after the new version passed its health gate; a failure fails the deployment. */
    postDeployCommand: releaseCommandSchema,
    /** DEPLOY-054: wall-clock budget for each pre/post-deploy command. Defaults to 600s. */
    lifecycleCommandTimeoutSeconds: z.int().positive().optional(),
    /**
     * DEPLOY-048: build-time variables (`ARG`) for an image build. They are visible in the
     * image history, so a secret must never be stored here — `buildSecrets` exists for that.
     */
    buildArgs: z.record(z.string(), z.string()).optional(),
    /**
     * DEPLOY-048: names of environment variables exposed to the build as BuildKit secret
     * mounts. The value is resolved at build time and never becomes a build arg.
     */
    buildSecrets: z.array(z.string()).optional(),
    /** Build timeout/CPU/memory metadata applied on the next build. */
    buildResources: buildResourcesSchema.optional(),
    /**
     * FEAT-067: gate a release on the vulnerabilities found in the image it built.
     * Disabled by default; the resolver applies the defaults for an absent or partial row.
     */
    securityScan: securityScanPolicySchema.optional(),
    /**
     * FEAT-069: per-service image auto-update. Stored for every runner so an
     * image service is not refused by its saved runner; anything that is not a
     * prebuilt image source is reported `unsupported`, never deployed.
     */
    autoUpdate: imageAutoUpdatePolicySchema.optional(),
} as const

export const kubernetesRunnerConfigSchema = z
    .object({
        ...executionShape,
        namespace: z.string().min(1).optional(),
        deploymentName: z.string().min(1).optional(),
        replicas: z.int().positive().optional(),
        serviceAccountName: z.string().optional(),
    })
    .strict()

/**
 * Manual container (docker run) — the process command is provided
 * explicitly in `startCommand` (unlike compose/orchestrator where the
 * command lives inside the manifest).
 */
export const manualRunnerConfigSchema = z
    .object({
        ...executionShape,
        startCommand: z.string().min(1).optional(),
    })
    .strict()

/** A sub-service detected inside an orchestrator (compose) manifest. */
export const orchestratorSubServiceSchema = z
    .object({
        name: z.string().min(1),
        image: z.string().min(1),
        build: z
            .object({
                context: z.string().optional(),
                dockerfile: z.string().optional(),
                args: z.record(z.string(), z.string()).default({}),
            })
            .optional(),
        command: z.string().optional(),
        entrypoint: z.string().optional(),
        // Networking (per sub-service — the orchestrator delegates here).
        port: z.int().positive().optional(),
        ports: z.array(z.int().positive()).default([]),
        portMappings: z
            .array(
                z.object({
                    containerPort: z.int().positive(),
                    hostPort: z.int().positive().optional(),
                    protocol: z.enum(['tcp', 'udp']),
                    name: z.string().optional(),
                })
            )
            .default([]),
        expose: z.boolean().default(false),
        tls: z
            .object({
                enabled: z.boolean().default(false),
                certSecretRef: z.string().optional(),
                httpRedirect: z.boolean().default(true),
            })
            .default({ enabled: false, httpRedirect: true }),
        networks: z.array(z.string()).default([]),
        customDomains: z.array(z.string()).default([]),
        environment: z.record(z.string(), z.string()).default({}),
        volumes: z.array(z.string()).default([]),
        labels: z.record(z.string(), z.string()).default({}),
        secrets: z.array(z.string()).default([]),
        dependsOn: z.array(z.string()).default([]),
        dependsOnCondition: z
            .enum([
                'service_started',
                'service_healthy',
                'service_completed_successfully',
            ])
            .default('service_started'),
        replicas: z.int().positive().default(1),
        healthCheck: z
            .object({
                test: z.array(z.string()).default(['CMD-SHELL', 'exit 0']),
                interval: z.number().positive().optional(),
                timeout: z.number().positive().optional(),
                retries: z.int().min(0).optional(),
                startPeriod: z.number().positive().optional(),
            })
            .optional(),
        resources: z
            .object({
                cpus: z.number().positive().optional(),
                memory: z.string().optional(),
            })
            .optional(),
        restart: z
            .enum(['no', 'always', 'on-failure', 'unless-stopped'])
            .default('no'),
    })
    .strict()

/**
 * Orchestrator — a multi-service manifest (docker-compose) that owns
 * the sub-services detected inside it. The orchestrator itself has no
 * startCommand; each sub-service declares its own image/runtime.
 *
 * HIERARCHY: the orchestrator's `environment` cascades into every
 * sub-service (sub-service env overrides per key). Networking/ports/domains
 * are configured per sub-service, NOT on the orchestrator.
 */
export const orchestratorRunnerConfigSchema = z
    .object({
        strategy: serviceRunnerStrategySchema,
        networkMode: runnerNetworkModeSchema,
        gracefulShutdownSeconds: z.int().min(0),
        /** FEAT-045: where the scheduler may place the stack's tasks. */
        placement: advancedPlacementSchema.optional(),
        /** FEAT-045: how the swarm replaces the stack's tasks. */
        updateConfig: advancedUpdateConfigSchema.optional(),
        /**
         * Service-level horizontal autoscaling. The runtime only enforces it on
         * an active swarm; this runner keeps the saved policy and reports it
         * unsupported.
         */
        autoscaling: autoscalingPolicySchema.optional(),
        /** FEAT-067: gate the built image on its vulnerabilities before it runs. */
        securityScan: securityScanPolicySchema.optional(),
        /** FEAT-069: per-service prebuilt-image auto-update. */
        autoUpdate: imageAutoUpdatePolicySchema.optional(),
        /** Build timeout/CPU/memory metadata applied on the next build. */
        buildResources: buildResourcesSchema.optional(),
        composeFile: z.string().min(1).optional(),
        composeProjectName: z.string().optional(),
        profiles: z.array(z.string().min(1)).default([]),
        subServices: z.array(orchestratorSubServiceSchema).default([]),
        environment: z.record(z.string(), z.string()).default({}),
        /**
         * SELF-DEPLOY SCOPE — what a push to this orchestrator's repo deploys.
         *  - whole-stack:  parent + ALL children, in dependency order (compose up).
         *  - changed-only: use the webhook's changed-paths to deploy only affected
         *                  services (GitHub `paths:` / Vercel monorepo skipping).
         */
        autoDeploySubtree: z
            .enum(['whole-stack', 'changed-only'])
            .default('whole-stack'),
        /**
         * PREVIEW SCOPE — what a PR preview of this orchestrator includes.
         *  - whole-stack:  the whole product preview (web + api + db + …).
         *  - changed-only: only services touched by the PR (Railway Focused PRs).
         */
        previewScope: z
            .enum(['whole-stack', 'changed-only'])
            .default('whole-stack'),
    })
    .strict()

export const workerRuntimeRunnerConfigSchema = z
    .object({
        ...executionShape,
        queueName: z.string().min(1).optional(),
        concurrency: z.int().positive().optional(),
        maxRetries: z.int().min(0).optional(),
    })
    .strict()

export const nomadRunnerConfigSchema = z
    .object({
        ...executionShape,
        jobName: z.string().min(1).optional(),
        datacenter: z.string().min(1).optional(),
        nomadNamespace: z.string().optional(),
    })
    .strict()

export const staticRunnerConfigSchema = z
    .object({
        // A static site has no running old version to roll beside; the form
        // pins this value and the runtime runner has no rolling sequence.
        strategy: z.literal('recreate'),
        strategyOptions: z
            .object({
                progressDeadlineSeconds: z.int().positive().optional(),
                drainSeconds: z.int().nonnegative().optional(),
                canaryPauseSeconds: z.int().nonnegative().optional(),
                canaryWeight: z.int().min(1).max(99).optional(),
                maxUnavailable: z.int().nonnegative().optional(),
                maxSurge: z.int().nonnegative().optional(),
            })
            .strict()
            .optional(),
        environmentStrategies: perEnvironmentStrategySchema.optional(),
        startCommand: z.string().optional(),
        args: z.array(z.string()).default([]),
        ports: z.array(z.int().positive()).default([]),
        volumeMounts: z.array(z.string()).default([]),
        /** PROJ-044: typed persistent storage, resolved with `volumeMounts`. */
        volumes: z.array(serviceVolumeSchema).optional(),
        secretRefs: z.array(z.string()).default([]),
        networkMode: runnerNetworkModeSchema,
        gracefulShutdownSeconds: z.int().min(0),
        /** FEAT-045: stored for parity; static sites run no scheduler tasks. */
        placement: advancedPlacementSchema.optional(),
        /** FEAT-045: stored for parity; static sites run no scheduler tasks. */
        updateConfig: advancedUpdateConfigSchema.optional(),
        /**
         * Service-level horizontal autoscaling. A static site has no replicas;
         * the runtime reports it unsupported and never scales it.
         */
        autoscaling: autoscalingPolicySchema.optional(),
        /** FEAT-067: gate the built image on its vulnerabilities before it runs. */
        securityScan: securityScanPolicySchema.optional(),
        /** FEAT-069: per-service prebuilt-image auto-update. */
        autoUpdate: imageAutoUpdatePolicySchema.optional(),
        /** Build timeout/CPU/memory metadata applied on the next build. */
        buildResources: buildResourcesSchema.optional(),
        outputDir: z.string().min(1).optional(),
        /** Directory index document. Defaults to `index.html`. */
        indexFile: z.string().min(1).optional(),
        errorPage: z.string().optional(),
        /** Shell command that produces `outputDir` (required to build). */
        buildCommand: z.string().min(1).optional(),
        /** Toolchain image the build command runs in. */
        buildImage: z.string().min(1).optional(),
        /** Serve `indexFile` for unknown paths. Defaults to true. */
        spaFallback: z.boolean().optional(),
        /** Canonical trailing slash. Defaults to `ignore`. */
        trailingSlash: z.enum(['always', 'never', 'ignore']).optional(),
        /** Serve `/about` from `/about.html`. Defaults to false. */
        cleanUrls: z.boolean().optional(),
        /** Cache-Control for the default and `/assets/` response classes. */
        cacheControl: z
            .object({
                default: z.string().min(1).optional(),
                assets: z.string().min(1).optional(),
            })
            .strict()
            .optional(),
        /** Global response headers. */
        headers: z.record(z.string().min(1), z.string()).optional(),
        /** Exact-path redirects. */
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

export const runnerConfigSchemaById = {
    manual: manualRunnerConfigSchema,
    orchestrator: orchestratorRunnerConfigSchema,
    compose: composeStackRunnerConfigSchema,
    kubernetes: kubernetesRunnerConfigSchema,
    'worker-runtime': workerRuntimeRunnerConfigSchema,
    nomad: nomadRunnerConfigSchema,
    static: staticRunnerConfigSchema,
    mock: mockServiceConfigSchema,
} as const

export const serviceRunnerConfigUnionSchema = z.union([
    manualRunnerConfigSchema,
    orchestratorRunnerConfigSchema,
    composeStackRunnerConfigSchema,
    kubernetesRunnerConfigSchema,
    workerRuntimeRunnerConfigSchema,
    nomadRunnerConfigSchema,
    staticRunnerConfigSchema,
    mockServiceConfigSchema,
])
