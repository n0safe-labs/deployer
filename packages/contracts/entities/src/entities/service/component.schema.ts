import z from 'zod/v4'

import { watchPathsSchema } from './watch-paths'

/**
 * The service model: a SERVICE holds one or more COMPONENTS, each declaring a PROVIDER (where
 * it comes from), a BUILDER (what turns code into an image, only for code) and a RUNNER (how
 * the image is executed). See `docs/architecture/service-model.md`.
 *
 * These are the same shapes the dashboard writes (`apps/dashboard/src/domains/source/model.ts`,
 * `source/runner.ts`, `topology/types.ts`), so the dashboard can stop keeping them client side.
 * Everything is a plain value: the pure logic that reads them lives in `component.logic.ts`.
 *
 * Every export is prefixed `component` so `export *` from the package root cannot collide.
 */

// ── provider ─────────────────────────────────────────────────────────────────

export const COMPONENT_PROVIDERS = [
    'github',
    'gitlab',
    'bitbucket',
    'gitea',
    'git-url',
    'docker-hub',
    'ghcr',
    'gitlab-registry',
    'quay',
    'ecr',
    'gar',
    'acr',
    'registry-url',
    'upload',
    'archive-url',
    'template',
    'service',
] as const

export const componentProviderSchema = z.enum(COMPONENT_PROVIDERS)
export type ComponentProvider = z.infer<typeof componentProviderSchema>

export const COMPONENT_REF_TYPES = [
    'branch',
    'tag',
    'commit',
    'version',
    'digest',
    'pattern',
    'latest',
] as const
export const componentRefTypeSchema = z.enum(COMPONENT_REF_TYPES)
export type ComponentRefType = z.infer<typeof componentRefTypeSchema>

export const COMPONENT_TRIGGERS = [
    'push',
    'tag',
    'new-image',
    'upstream',
    'manual',
] as const
export const componentTriggerSchema = z.enum(COMPONENT_TRIGGERS)
export type ComponentTrigger = z.infer<typeof componentTriggerSchema>

export const componentTargetPlatformSchema = z.enum([
    'auto',
    'linux/amd64',
    'linux/arm64',
])

/**
 * Where a component comes from and what starts a release. `connectionId` is the connected
 * account (a registry, a git host app); a pasted credential is stored as `credentialRef`, the
 * NAME of a secret, never the secret itself.
 */
export const componentSourceSchema = z
    .object({
        provider: componentProviderSchema,
        connectionId: z.string().min(1).nullable().default(null),
        /** Name of a stored secret (deploy key, token) used when no connected account is chosen. */
        credentialRef: z.string().min(1).nullable().default(null),
        /** `owner/repo`, a git URL, an image name without host or tag, an archive URL, a template id, a service id. */
        location: z.string().default(''),
        /** Registry host when the provider does not imply it. */
        host: z.string().default(''),
        refType: componentRefTypeSchema,
        ref: z.string().default(''),
        rootDirectory: z.string().default(''),
        watchPaths: watchPathsSchema.default([]),
        submodules: z.boolean().default(false),
        trigger: componentTriggerSchema,
        platform: componentTargetPlatformSchema.default('auto'),
    })
    .strict()
export type ComponentSource = z.infer<typeof componentSourceSchema>

// ── builder ──────────────────────────────────────────────────────────────────

export const COMPONENT_BUILDERS = [
    'auto',
    'dockerfile',
    'nixpacks',
    'railpack',
    'buildpacks',
    'static',
    'compose',
] as const
export const componentBuilderKindSchema = z.enum(COMPONENT_BUILDERS)
export type ComponentBuilderKind = z.infer<typeof componentBuilderKindSchema>

export const componentBuildArgSchema = z
    .object({
        key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
        value: z.string(),
        secret: z.boolean().default(false),
    })
    .strict()

export const componentBuildSchema = z
    .object({
        builder: componentBuilderKindSchema.default('auto'),
        dockerfilePath: z.string().default('Dockerfile'),
        composeFile: z.string().default('docker-compose.yml'),
        composeService: z.string().default(''),
        context: z.string().default('.'),
        target: z.string().default(''),
        installCommand: z.string().default(''),
        buildCommand: z.string().default(''),
        outputDirectory: z.string().default(''),
        /** Serve the index document for unknown paths. */
        spaFallback: z.boolean().default(false),
        /** Canonical trailing slash. */
        trailingSlash: z.enum(['always', 'never', 'ignore']).default('ignore'),
        /** Serve `/about` from `/about.html`. */
        cleanUrls: z.boolean().default(false),
        /** Cache-Control for HTML and for `/assets/`. */
        cacheControl: z
            .object({
                default: z.string().optional(),
                assets: z.string().optional(),
            })
            .strict()
            .default({}),
        builderImage: z.string().default('paketobuildpacks/builder-jammy-base'),
        runImage: z.string().default(''),
        platform: z
            .enum(['auto', 'linux/amd64', 'linux/arm64'])
            .default('auto'),
        network: z.enum(['default', 'host', 'none']).default('default'),
        pull: z.boolean().default(false),
        ssh: z.boolean().default(false),
        cacheFrom: z.array(z.string()).default([]),
        secrets: z
            .array(
                z.object({
                    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
                    required: z.boolean().default(false),
                })
            )
            .default([]),
        runsOn: z.enum(['shared', 'dedicated']).default('shared'),
        cache: z.boolean().default(true),
        args: z.array(componentBuildArgSchema).default([]),
        /**
         * What `detect` decided the last time it ran: the builder it chose and the signal that
         * decided it. Written by the platform, ignored on input.
         */
        detected: z
            .object({
                builder: componentBuilderKindSchema.exclude(['auto']),
                reason: z.string(),
                at: z.string(),
            })
            .nullable()
            .default(null),
    })
    .strict()
export type ComponentBuild = z.infer<typeof componentBuildSchema>

// ── runner ───────────────────────────────────────────────────────────────────

export const COMPONENT_RUNNER_KINDS = [
    'service',
    'function',
    'schedule',
    'job',
    'daemon',
    'static',
] as const
export const componentRunnerKindSchema = z.enum(COMPONENT_RUNNER_KINDS)
export type ComponentRunnerKind = z.infer<typeof componentRunnerKindSchema>

export const componentRunnerEngineSchema = z.enum(['auto', 'docker', 'swarm'])
export type ComponentRunnerEngine = z.infer<typeof componentRunnerEngineSchema>

export const componentHealthProbeSchema = z
    .object({
        type: z.enum(['none', 'http', 'tcp', 'exec']).default('none'),
        port: z.int().min(1).max(65_535).nullable().default(null),
        scheme: z.enum(['http', 'https']).default('http'),
        method: z.enum(['GET', 'HEAD']).default('GET'),
        path: z.string().default(''),
        command: z.string().default(''),
        intervalSeconds: z.int().nonnegative().default(10),
        timeoutSeconds: z.int().nonnegative().default(3),
        failureThreshold: z.int().nonnegative().default(3),
        successThreshold: z.int().min(1).default(1),
        startPeriodSeconds: z.int().nonnegative().default(15),
    })
    .strict()
export type ComponentHealthProbe = z.infer<typeof componentHealthProbeSchema>

export const componentVolumeSchema = z
    .object({
        mountPath: z.string().startsWith('/'),
        sizeGiB: z.int().min(1),
        persistent: z.boolean().default(true),
    })
    .strict()
export type ComponentVolume = z.infer<typeof componentVolumeSchema>

export const componentRunnerSchema = z
    .object({
        kind: componentRunnerKindSchema,
        engine: componentRunnerEngineSchema.default('auto'),
        command: z.string().default(''),
        entrypoint: z.string().default(''),
        workingDir: z.string().default(''),
        user: z.string().default(''),
        restart: z
            .enum(['on-failure', 'always', 'never'])
            .default('on-failure'),
        stopSignal: z.enum(['SIGTERM', 'SIGINT', 'SIGQUIT']).default('SIGTERM'),
        graceSeconds: z.int().min(0).max(3600).default(30),
        health: componentHealthProbeSchema.default(
            componentHealthProbeSchema.parse({})
        ),
        volumes: z.array(componentVolumeSchema).default([]),
        cpu: z
            .string()
            .regex(/^(\d+(\.\d+)?)?$/)
            .default(''),
        memory: z
            .string()
            .regex(/^(\d+(\.\d+)?\s*[kmgKMG]?)?$/)
            .default(''),
        readOnlyRoot: z.boolean().default(false),
        nonRoot: z.boolean().default(false),
        schedule: z.string().default(''),
        timezone: z.string().default('UTC'),
        scheduleOverlap: z.enum(['skip', 'allow', 'replace']).default('skip'),
        restartAttempts: z.int().nonnegative().default(0),
        restartBackoffSeconds: z.int().nonnegative().default(0),
        jobRetries: z.int().nonnegative().default(0),
        jobTimeoutSeconds: z.int().nonnegative().default(0),
        jobTtlSeconds: z.int().nonnegative().default(0),
        functionConcurrency: z.int().min(1).default(10),
        functionMaxInstances: z.int().min(1).default(20),
        functionIdleSeconds: z.int().min(10).default(300),
        functionTimeoutSeconds: z.int().min(1).default(60),
        daemonNodeSelector: z
            .array(z.object({ key: z.string(), value: z.string() }))
            .default([]),
        labels: z.record(z.string(), z.string()).default({}),
        networkMode: z
            .enum(['default', 'bridge', 'host', 'none', 'overlay'])
            .default('default'),
        init: z.boolean().default(false),
        tty: z.boolean().default(false),
        stdinOpen: z.boolean().default(false),
        dns: z.array(z.string()).default([]),
        extraHosts: z.array(z.string()).default([]),
        capAdd: z.array(z.string()).default([]),
        capDrop: z.array(z.string()).default([]),
        securityOpts: z.array(z.string()).default([]),
        sysctls: z
            .array(z.object({ key: z.string(), value: z.string() }))
            .default([]),
        ulimits: z
            .array(
                z.object({
                    name: z.string(),
                    soft: z.int().nonnegative(),
                    hard: z.int().nonnegative(),
                })
            )
            .default([]),
        tmpfs: z.array(z.string()).default([]),
        pidMode: z.enum(['private', 'host']).default('private'),
        devices: z
            .array(
                z.object({
                    path: z.string(),
                    permissions: z.string(),
                })
            )
            .default([]),
    })
    .strict()
export type ComponentRunner = z.infer<typeof componentRunnerSchema>

// ── placement, rollout, ports ────────────────────────────────────────────────

export const componentPlacementSchema = z
    .object({
        mode: z
            .enum(['replicated', 'global', 'stateful'])
            .default('replicated'),
        replicas: z.int().min(0).default(1),
        nodeSelector: z.record(z.string(), z.string()).default({}),
        spread: z
            .object({
                by: z.enum(['node', 'zone', 'region']),
                maxSkew: z.int().min(1),
                whenUnsatisfiable: z.enum(['schedule', 'block']),
            })
            .nullable()
            .default(null),
        affinity: z
            .array(
                z.object({
                    with: z.string(),
                    kind: z.enum(['prefer', 'require', 'avoid']),
                })
            )
            .default([]),
        minAvailable: z.int().min(0).default(0),
        priority: z
            .enum(['low', 'normal', 'high', 'critical'])
            .default('normal'),
    })
    .strict()
export type ComponentPlacement = z.infer<typeof componentPlacementSchema>

export const componentRolloutSchema = z
    .object({
        strategy: z
            .enum(['rolling', 'recreate', 'blue-green', 'canary'])
            .default('rolling'),
        maxSurge: z.int().min(0).default(1),
        maxUnavailable: z.int().min(0).default(0),
        canarySteps: z
            .array(
                z.object({
                    weight: z.int().min(1).max(100),
                    pauseMinutes: z.int().min(0),
                })
            )
            .default([]),
        autoRollback: z.boolean().default(true),
    })
    .strict()
export type ComponentRollout = z.infer<typeof componentRolloutSchema>

export const componentPortSchema = z
    .object({
        name: z.string().min(1),
        number: z.int().min(1).max(65535),
        protocol: z
            .enum(['http', 'https', 'grpc', 'tcp', 'udp'])
            .default('http'),
        exposure: z
            .enum(['process', 'service', 'project', 'global', 'public'])
            .default('service'),
        publishedAs: z.int().min(1).max(65535).nullable().default(null),
    })
    .strict()
export type ComponentPort = z.infer<typeof componentPortSchema>

// ── the component ────────────────────────────────────────────────────────────

export const COMPONENT_PRIMITIVES = [
    'webapp',
    'api',
    'static-site',
    'worker',
    'cron',
    'job',
    'database',
    'cache',
    'queue',
    'object-storage',
    'search',
    'tool',
    'proxy',
    'gateway',
    'function',
] as const
export const componentPrimitiveSchema = z.enum(COMPONENT_PRIMITIVES)
export type ComponentPrimitive = z.infer<typeof componentPrimitiveSchema>

export const componentNameSchema = z
    .string()
    .regex(
        /^[a-z][a-z0-9-]{0,62}$/,
        'Component names are lowercase letters, digits and "-", starting with a letter'
    )

/** What a client may set. Every group that has a sensible default is optional. */
export const componentInputSchema = z
    .object({
        name: componentNameSchema,
        primitive: componentPrimitiveSchema,
        source: componentSourceSchema,
        /** `null` (or absent) for a source that already yields an image. */
        build: componentBuildSchema.nullable().optional(),
        runner: componentRunnerSchema,
        placement: componentPlacementSchema.default(
            componentPlacementSchema.parse({})
        ),
        rollout: componentRolloutSchema.default(
            componentRolloutSchema.parse({})
        ),
        /** What is specific to the primitive: a cron's `schedule`, a database's `engine`. */
        config: z.record(z.string(), z.string()).default({}),
        ports: z.array(componentPortSchema).default([]),
        composeService: z.string().min(1).nullable().default(null),
    })
    .strict()
export type ComponentInput = z.infer<typeof componentInputSchema>

export const componentSchema = componentInputSchema.extend({
    id: z.uuid(),
    serviceId: z.uuid(),
    /** Position in the service, as the operator ordered them; the release order is by primitive. */
    position: z.int().min(0),
    build: componentBuildSchema.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type Component = z.infer<typeof componentSchema>

/** A wire between two components of the SAME service: no grant, never in the project network. */
export const componentLinkInputSchema = z
    .object({
        fromComponentId: z.uuid(),
        toComponentId: z.uuid(),
        /** The target's port name; `null` means its first port. */
        toPort: z.string().min(1).nullable().default(null),
        alias: z.string().regex(/^[a-z][a-z0-9-]*$/),
        envVar: z
            .string()
            .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
            .nullable()
            .default(null),
    })
    .strict()
export type ComponentLinkInput = z.infer<typeof componentLinkInputSchema>

export const componentLinkSchema = componentLinkInputSchema.extend({
    id: z.uuid(),
    serviceId: z.uuid(),
    createdAt: z.string(),
})
export type ComponentLink = z.infer<typeof componentLinkSchema>

// ── releases ─────────────────────────────────────────────────────────────────

export const COMPONENT_RELEASE_ACTIONS = [
    'run-first',
    'build',
    'pull',
    'leave',
    'schedule',
    'follow',
] as const
export const componentReleaseActionSchema = z.enum(COMPONENT_RELEASE_ACTIONS)
export type ComponentReleaseAction = z.infer<
    typeof componentReleaseActionSchema
>

export const componentReleaseStatusSchema = z.enum([
    'planned',
    'running',
    'succeeded',
    'failed',
    'skipped',
    'rolled_back',
])
export type ComponentReleaseStatus = z.infer<
    typeof componentReleaseStatusSchema
>

/** One step of a service release: what happens to one component, and the image it ends up on. */
export const componentReleaseStepSchema = z
    .object({
        componentId: z.uuid(),
        name: z.string(),
        primitive: componentPrimitiveSchema,
        rank: z.int().min(0),
        action: componentReleaseActionSchema,
        text: z.string(),
        status: componentReleaseStatusSchema,
        /** The image the component runs after this step (null while unknown). */
        image: z.string().nullable(),
        /** The image it ran before, which a rollback restores. */
        previousImage: z.string().nullable(),
        detail: z.string().nullable(),
    })
    .strict()
export type ComponentReleaseStep = z.infer<typeof componentReleaseStepSchema>

export const serviceReleaseSchema = z
    .object({
        id: z.uuid(),
        serviceId: z.uuid(),
        kind: z.enum(['release', 'rollback']),
        status: componentReleaseStatusSchema,
        /** For a rollback: the release it undoes. */
        rollbackOf: z.uuid().nullable(),
        steps: z.array(componentReleaseStepSchema),
        createdAt: z.string(),
        finishedAt: z.string().nullable(),
    })
    .strict()
export type ServiceRelease = z.infer<typeof serviceReleaseSchema>
