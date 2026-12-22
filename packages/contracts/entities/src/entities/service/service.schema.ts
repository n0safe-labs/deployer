import z from 'zod/v4'

import {
    serviceProviderTypeSchema,
    serviceRunnerTypeSchema,
    serviceTypeSchema,
    perEnvironmentStrategySchema,
} from '@deployer/contracts-common'

import { previewSourceTemplateSchema } from '../configuration/preview-template.schema'
import { serviceNetworkConfigSchema } from '../project/network.schema'
import { traefikDynamicConfigSchema } from '../traefik/index'

import { implementedContractSchema } from './mock-config.schema'
import { servicePatchesSchema } from './patch.schema'
import {
    serviceConfigFileSchema,
    servicePodIssues,
    serviceSidecarSchema,
} from './pod.schema'
import {
    servicePortMappingSchema,
    serviceProcessSchema,
    serviceTopologyIssues,
} from './process.schema'
import {
    providerConfigSchemaById,
    serviceProviderConfigUnionSchema,
} from './provider-config.schema'
import {
    runnerConfigSchemaById,
    serviceRunnerConfigUnionSchema,
} from './runner-config.schema'

/**
 * PROJ-025: where a variable is consumed. `runtime` (the default when the key is
 * absent) is the workload's container; `build` reaches only the builder — as a
 * build arg, or as a BuildKit secret when the key is also a secret — and is
 * removed from the runtime environment; `both` is passed to each.
 */
export const envVariableScopeSchema = z.enum(['build', 'runtime', 'both'])
export type EnvVariableScope = z.infer<typeof envVariableScopeSchema>

/** H07: persisted service lifecycle. Only active services may deploy. */
export const serviceStateSchema = z.enum(['active', 'draft'])
export type ServiceState = z.infer<typeof serviceStateSchema>

/** H07: what a draft was meant to be, mirroring the dashboard readiness Intent. */
export const serviceDraftIntentSchema = z.union([
    z.object({ kind: z.literal('any-service') }),
    z.object({
        kind: z.literal('service'),
        primitive: z.string(),
        source: z.enum(['git', 'image', 'template', 'none']),
        privateImage: z.boolean().optional(),
        publicPorts: z.boolean(),
        runner: z.enum(['container', 'function', 'job']).optional(),
        secrets: z.boolean().optional(),
    }),
])
export type ServiceDraftIntent = z.infer<typeof serviceDraftIntentSchema>

/** H07: blockers and intent stored on a draft service row; cleared when published. */
export const serviceDraftSetupSchema = z.object({
    unmet: z.array(z.string()),
    intent: serviceDraftIntentSchema.optional(),
})
export type ServiceDraftSetup = z.infer<typeof serviceDraftSetupSchema>

/**
 * Plain refinement-free object shape (NO superRefine, NO lazy `children`).
 * Safe for `.shape` access and for `.omit()/.partial()` in create/update
 * input schemas (zod v4 forbids those on refined objects).
 */
export const serviceObjectShape = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    type: serviceTypeSchema,
    /** Per-environment rollout strategy — the strategy of the target env wins. */
    environmentStrategies: perEnvironmentStrategySchema.optional(),
    providerId: serviceProviderTypeSchema,
    providerConfig: serviceProviderConfigUnionSchema.nullable(),
    builderId: serviceRunnerTypeSchema,
    builderConfig: serviceRunnerConfigUnionSchema.nullable(),
    port: z.number().int().nullable(),
    /**
     * PROJ-048: the process list of a multi-process service (Procfile style).
     * `null` means the single implicit process the service has always run.
     */
    processes: z.array(serviceProcessSchema).nullable().optional(),
    /** PROJ-048: extra published container ports / host-port mappings. */
    portMappings: z.array(servicePortMappingSchema).nullable().optional(),
    /**
     * POD: extra containers started alongside the primary one (the compose
     * runner realizes them on the pod network; a single-container runner
     * refuses the service instead of dropping them). `null`/absent = no sidecar.
     */
    sidecars: z.array(serviceSidecarSchema).nullable().optional(),
    /**
     * POD: files materialized per deployment and mounted read-only at `target`
     * (the compose runner's ConfigMap equivalent).
     */
    configFiles: z.array(serviceConfigFileSchema).nullable().optional(),
    /**
     * FEAT-046: file overlays applied to the checkout BEFORE the builder runs.
     * Optional so every fixture and caller that predates patches keeps working;
     * absent and `null` both mean "no overlay".
     */
    patches: servicePatchesSchema.nullable().optional(),
    /**
     * PROJ-043: the desired replica count. Optional in the schema only so the
     * fixtures written before the column keep type-checking; the column is
     * NOT NULL with a default of 1, so a read DTO always carries it.
     */
    replicas: z.number().int().min(0).max(100).optional(),
    /**
     * PROJ-042: the task restart policy and the cap on restart attempts. `null`
     * = the runner's own default; `maxAttempts` is what parks a crash loop.
     */
    restartPolicy: z
        .object({
            condition: z.enum(['none', 'on-failure', 'any']).optional(),
            maxAttempts: z.number().int().nonnegative().optional(),
            delaySeconds: z.number().nonnegative().optional(),
        })
        .nullable()
        .optional(),
    environmentVariables: z.record(z.string(), z.string()).nullable(),
    /**
     * Keys of `environmentVariables` whose value is SECRET (PROJ-021): those
     * values come back masked and are replaced only when a new one is sent.
     * Optional so the many fixtures that predate the field keep type-checking.
     */
    secretEnvironmentVariables: z.array(z.string()).nullable().optional(),
    /**
     * PROJ-021: per-key "last changed by/at" for the secret keys above — a
     * timestamp and a user id, never a value. Server-written only: the create
     * and update input schemas omit it.
     */
    environmentVariablesAudit: z
        .record(z.string(), z.object({ at: z.string(), by: z.string() }))
        .nullable()
        .optional(),
    /**
     * PROJ-025: `key → build|runtime|both` for the variables above. Absent means
     * `runtime` for every key. A `build` key is passed to the builder (never to
     * the running container) and carried in no read model or manifest value.
     */
    environmentVariableScopes: z
        .record(z.string(), envVariableScopeSchema)
        .nullable()
        .optional(),
    resourceLimits: z
        .object({
            memory: z.string().optional(),
            cpu: z.string().optional(),
            storage: z.string().optional(),
            /** PROJ-042: what the scheduler may reserve, when it differs from the cap. */
            reservations: z
                .object({
                    memory: z.string().optional(),
                    cpu: z.string().optional(),
                })
                .optional(),
        })
        .nullable(),
    healthCheckPath: z.string().nullable(),
    healthCheckInterval: z.number().int().nullable(),
    healthCheckTimeout: z.number().int().nullable(),
    healthCheckRetries: z.number().int().nullable(),
    /**
     * PROJ-047: the rest of the probe, reported as the deploy applies it.
     * Optional so DTO snapshots and fixtures that predate the fields keep
     * type-checking; the DB defaults describe the effective value.
     */
    healthCheckMethod: z.enum(['GET', 'HEAD', 'POST']).nullable().optional(),
    healthCheckScheme: z.enum(['http', 'https']).nullable().optional(),
    healthCheckHost: z.string().nullable().optional(),
    /** Probe port; null means the service's own `port`. */
    healthCheckPort: z.number().int().nullable().optional(),
    /** Seconds before failed probes count (`StartPeriod`). */
    healthCheckStartPeriod: z.number().int().nullable().optional(),
    /** Required HTTP status; null means "any 2xx". */
    healthCheckExpectedStatus: z.number().int().nullable().optional(),
    /** Required substring of the response body. */
    healthCheckExpectedText: z.string().nullable().optional(),
    /** Shell command run inside the container instead of an HTTP probe. */
    healthCheckCommand: z.string().nullable().optional(),
    deploymentRetention: z
        .object({
            maxSuccessfulDeployments: z.number().optional(),
            /** DEPLOY-052: local images to keep for rollback. Default 5. */
            maxImages: z.number().optional(),
            keepArtifacts: z.boolean().optional(),
            autoCleanup: z.boolean().optional(),
            cleanupSchedule: z.string().optional(),
        })
        .nullable(),
    traefikConfig: traefikDynamicConfigSchema.nullable(),
    customDomains: z.array(z.string()).nullable(),
    /** Provider-backed network config (DNS provider + zone + record policy). */
    network: serviceNetworkConfigSchema.nullable(),
    /**
     * The contract this service implements (DI semantics). A mock must match
     * the replaced service's contractRef — see mock-config.schema.ts.
     */
    implementsContract: implementedContractSchema.nullable(),
    /** Per-service preview resolution template (how previews of THIS service resolve). */
    preview: previewSourceTemplateSchema.nullable(),
    isActive: z.boolean(),
    /** H07: 'draft' rows are persisted but not deployable; read DTOs always fill it. */
    state: serviceStateSchema.optional(),
    revision: z.number().int().min(1).optional(),
    setup: serviceDraftSetupSchema.nullable().optional(),
    createdBy: z.string().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    // ==========================================
    // HIERARCHY (sub-services)
    // A sub-service is a REAL service row linked to its parent. Any service
    // may have children (they become orchestrators); a child may itself have
    // children — full nesting. `children` is a read-model (computed tree).
    // ==========================================
    parentId: z.uuid().nullable(),
    parentPath: z.string().nullable(),
    depth: z.number().int().nonnegative().default(0),
    createdAt: z.string(),
    updatedAt: z.string(),
})

/** H07: the draft DTO shape shared by project and BFF draft contracts. */
export const serviceDraftViewShape = serviceObjectShape.extend({
    state: serviceStateSchema,
    revision: z.number().int().min(1),
    setup: serviceDraftSetupSchema.nullable(),
    createdBy: z.string().nullable(),
})

/** Refined variant: validates providerConfig/builderConfig against the ids. */
const serviceSchemaBase = serviceObjectShape.superRefine((service, ctx) => {
    // PROJ-048: unique process names, exactly one primary, unique ports.
    for (const issue of serviceTopologyIssues({
        processes: service.processes ?? null,
        portMappings: service.portMappings ?? null,
    })) {
        ctx.addIssue({
            code: 'custom',
            path: [issue.field],
            message: issue.message,
        })
    }

    // POD: unique sidecar names (never the primary), unique config file names
    // and mount targets. The same helper runs at deploy resolution, so a legacy
    // row cannot widen the plan past what the write side accepted.
    for (const issue of servicePodIssues({
        sidecars: service.sidecars ?? null,
        configFiles: service.configFiles ?? null,
    })) {
        ctx.addIssue({
            code: 'custom',
            path: [issue.field],
            message: issue.message,
        })
    }

    if (service.providerConfig !== null) {
        const providerSchema = providerConfigSchemaById[service.providerId]
        if (!providerSchema.safeParse(service.providerConfig).success) {
            ctx.addIssue({
                code: 'custom',
                path: ['providerConfig'],
                message: `providerConfig does not match providerId '${service.providerId}'.`,
            })
        }
    }

    if (service.builderConfig !== null) {
        const runnerSchema = runnerConfigSchemaById[service.builderId]
        if (!runnerSchema.safeParse(service.builderConfig).success) {
            ctx.addIssue({
                code: 'custom',
                path: ['builderConfig'],
                message: `builderConfig does not match builderId '${service.builderId}'.`,
            })
        }
    }
})

/**
 * Effective config of a service — the RESOLVED configuration after merging
 * inherited values from the parent chain (sub-service → parent → ... → root).
 * Follows the Docker-Compose merge model: single-values replace, maps merge
 * key-by-key with the child taking precedence.
 *
 * A sub-service "is a namespace" for everything below it: it inherits the
 * parent's runtime defaults unless it overrides them. This schema is the
 * read-model the UI shows for "what this service will actually run with".
 */
export const serviceEffectiveConfigSchema = z.object({
    /** Resolved container port (child overrides parent). */
    port: z.number().int().nullable(),
    /** Resolved resource limits (child overrides parent, field by field). */
    resourceLimits: z
        .object({
            memory: z.string().optional(),
            cpu: z.string().optional(),
            storage: z.string().optional(),
            /** PROJ-042: the scheduler reservation, when it differs from the cap. */
            reservations: z
                .object({
                    memory: z.string().optional(),
                    cpu: z.string().optional(),
                })
                .optional(),
        })
        .nullable(),
    /** Resolved env vars (key-by-key merge, child wins). */
    environmentVariables: z.record(z.string(), z.string()).nullable(),
    /** Resolved health check settings (child overrides parent). */
    healthCheck: z
        .object({
            path: z.string().nullable(),
            interval: z.number().int().nullable(),
            timeout: z.number().int().nullable(),
            retries: z.number().int().nullable(),
            /** PROJ-047 probe fields, inherited down the chain like the timings. */
            method: z.string().nullable().optional(),
            scheme: z.string().nullable().optional(),
            host: z.string().nullable().optional(),
            port: z.number().int().nullable().optional(),
            startPeriod: z.number().int().nullable().optional(),
            expectedStatus: z.number().int().nullable().optional(),
            expectedText: z.string().nullable().optional(),
            command: z.string().nullable().optional(),
        })
        .nullable(),
    /** Resolved deployment retention (child overrides parent). */
    deploymentRetention: z
        .object({
            maxSuccessfulDeployments: z.number().optional(),
            /** DEPLOY-052: local images to keep for rollback. Default 5. */
            maxImages: z.number().optional(),
            keepArtifacts: z.boolean().optional(),
            autoCleanup: z.boolean().optional(),
            cleanupSchedule: z.string().optional(),
        })
        .nullable(),
    /**
     * Resolved provider source (sourceUrl/branch etc.). A sub-service inherits
     * the parent's repository source unless it defines its own providerConfig.
     */
    providerConfig: serviceProviderConfigUnionSchema.nullable(),
    /** Resolved custom domains (own + inherited). */
    customDomains: z.array(z.string()).nullable(),
    /**
     * Resolved network config (DNS provider + zone + record policy). A
     * sub-service inherits the parent chain's network config unless it defines
     * its own (only explicitly-set fields override).
     */
    network: serviceNetworkConfigSchema.nullable(),
    /** Resolved contract this service implements (inherited down the chain). */
    implementsContract: implementedContractSchema.nullable(),
})

export type ServiceEffectiveConfig = z.infer<
    typeof serviceEffectiveConfigSchema
>

/**
 * Service DTO with its nested sub-services.
 *
 * Declared as recursive interfaces (instead of a plain `z.infer` of the
 * schema) because TypeScript's declaration emitter cannot name an anonymous
 * recursive type: it replaces the self-reference with `any` (emitted as
 * `ZodObject<elided, ...>`), which collapses `children` to
 * `Record<string, unknown>[]` for every consumer that type-checks declarations.
 * Annotating the schema with those interfaces keeps the recursion exact — see
 * the zod "recursive types" guidance.
 */
export interface Service extends z.infer<typeof serviceSchemaBase> {
    children?: Service[]
}

/** Input shape of {@link Service} (pre-validation, before defaults). */
export interface ServiceInput extends z.input<typeof serviceSchemaBase> {
    children?: ServiceInput[]
}

export const serviceSchema: z.ZodType<Service, ServiceInput> =
    serviceSchemaBase.extend({
        get children() {
            return z.array(serviceSchema).optional()
        },
    })

/** The service DTO extended with its resolved effective config (read-model). */
export const serviceWithEffectiveConfigSchema = serviceSchemaBase.extend({
    get children() {
        return z.array(serviceSchema).optional()
    },
    effectiveConfig: serviceEffectiveConfigSchema,
})

export type ServiceWithEffectiveConfig = z.infer<
    typeof serviceWithEffectiveConfigSchema
>
