import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Service health and components — two tabs of one service.
 *
 * ── WHAT IS REAL ───────────────────────────────────────────────────────────
 * The service row declares its health check (path, method, scheme, host, port, interval,
 * timeout, retries, start period, expected status/text, command), its process list, its port
 * mappings and its desired replicas. The runtime reports each container's Docker status,
 * Docker health, restart count, start time and port bindings. The runtime also lists the
 * deployments of the service, which is the only outcome record the platform keeps.
 *
 * ── WHAT IS NOT ────────────────────────────────────────────────────────────
 * There is no per-check result store, no latency series and no uptime history. `historyStored`
 * says so in the payload, so a screen renders "not stored" instead of inventing a probe. The
 * health service's own `/health` check is the PLATFORM's readiness, not this service's, so it
 * is not folded in here.
 *
 * ── WHY A CONTAINER IS NOT ATTRIBUTED TO A DECLARED PROCESS ────────────────
 * A container carries its service id, never the Procfile process that started it. The runtime
 * exposes processes per CONTAINER, not per declared name, so `association` is `service`: every
 * container of the service is matched to the service, and no row claims a process it cannot see.
 *
 * Every exported symbol is prefixed `serviceHealth…` / `serviceComponent…`: `index.ts`
 * re-exports every module with `export *`.
 */

// ─── Shared vocabulary ──────────────────────────────────────────────────────

export const serviceHealthSourceSchema = z.enum(['containers', 'deployments'])
export type ServiceHealthSource = z.output<typeof serviceHealthSourceSchema>

const serviceIdSchema = z.uuid()

/**
 * The health check the service row declares. Nullable fields are genuinely unset, which means
 * "the runner's default", not "disabled".
 */
export const serviceHealthCheckConfigSchema = z.object({
    path: z.string().nullable(),
    method: z.enum(['GET', 'HEAD', 'POST']).nullable(),
    scheme: z.enum(['http', 'https']).nullable(),
    host: z.string().nullable(),
    /** Dedicated probe port; null means the service's own `port`. */
    port: z.number().int().nullable(),
    intervalSeconds: z.number().int().nullable(),
    timeoutSeconds: z.number().int().nullable(),
    retries: z.number().int().nullable(),
    /** `StartPeriod` in seconds. */
    startPeriodSeconds: z.number().int().nullable(),
    /** Required HTTP status; null means "any 2xx". */
    expectedStatus: z.number().int().nullable(),
    expectedText: z.string().nullable(),
    /** A shell command run in the container instead of an HTTP probe. */
    command: z.string().nullable(),
})
export type ServiceHealthCheckConfig = z.output<
    typeof serviceHealthCheckConfigSchema
>

/** The container fields both tabs read, straight from the runtime's container list. */
export const serviceHealthContainerSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    status: z.enum([
        'created',
        'running',
        'paused',
        'restarting',
        'exited',
        'dead',
        'unknown',
    ]),
    health: z.enum(['healthy', 'unhealthy', 'starting', 'none']),
    restartCount: z.number().int().nonnegative(),
    startedAt: z.string().nullable(),
})
export type ServiceHealthContainer = z.output<
    typeof serviceHealthContainerSchema
>

/** One finished or in-flight deployment of the service; the platform's only outcome record. */
export const serviceHealthDeploymentSchema = z.object({
    id: z.uuid(),
    status: z.enum([
        'pending',
        'awaiting_approval',
        'queued',
        'building',
        'deploying',
        'success',
        'failed',
        'cancelled',
    ]),
    /** The environment name is user-defined, not a fixed kind. */
    environment: z.string(),
    createdAt: z.string(),
    /** When the rollout ended; null while it is still running. */
    completedAt: z.string().nullable(),
    errorMessage: z.string().nullable(),
    healthCheckUrl: z.string().nullable(),
})
export type ServiceHealthDeployment = z.output<
    typeof serviceHealthDeploymentSchema
>

// ─── Health tab ─────────────────────────────────────────────────────────────

export const serviceHealthViewSchema = z.object({
    serviceId: z.uuid(),
    check: serviceHealthCheckConfigSchema,
    containers: z.array(serviceHealthContainerSchema),
    /** Newest first. Empty when the runtime records no deployment for the service. */
    deployments: z.array(serviceHealthDeploymentSchema),
    /**
     * False today: the platform stores no per-check result, latency or uptime series. A screen
     * reads this instead of assuming an empty chart means "all fine".
     */
    historyStored: z.boolean(),
    notChecked: z.array(serviceHealthSourceSchema),
    denied: z.array(serviceHealthSourceSchema),
    generatedAt: z.string(),
})
export type ServiceHealthView = z.output<typeof serviceHealthViewSchema>

// ─── Components tab ─────────────────────────────────────────────────────────

export const serviceComponentProcessSchema = z.object({
    name: z.string().min(1),
    role: z.enum(['web', 'worker']),
    /** Null means the runner's start command for this process. */
    command: z.string().nullable(),
    replicas: z.number().int().nonnegative(),
    /** Null means the process inherits the service's own limits. */
    resourceLimits: z
        .object({
            memory: z.string().nullable(),
            cpu: z.string().nullable(),
        })
        .nullable(),
})
export type ServiceComponentProcess = z.output<
    typeof serviceComponentProcessSchema
>

export const serviceComponentPortMappingSchema = z.object({
    name: z.string().nullable(),
    containerPort: z.number().int().min(1).max(65535),
    hostPort: z.number().int().min(1).max(65535).nullable(),
    protocol: z.enum(['tcp', 'udp']),
})
export type ServiceComponentPortMapping = z.output<
    typeof serviceComponentPortMappingSchema
>

export const serviceComponentContainerSchema =
    serviceHealthContainerSchema.extend({
        ports: z.array(
            z.object({
                containerPort: z.number().int().min(1).max(65535),
                hostPort: z.number().int().min(1).max(65535).nullable(),
                protocol: z.enum(['tcp', 'udp']),
            })
        ),
    })
export type ServiceComponentContainer = z.output<
    typeof serviceComponentContainerSchema
>

export const serviceComponentsViewSchema = z.object({
    serviceId: z.uuid(),
    /** The process list the service row records; empty when it records none. */
    processes: z.array(serviceComponentProcessSchema),
    /** False when the runner starts the image's own command as one implicit process. */
    processesDeclared: z.boolean(),
    portMappings: z.array(serviceComponentPortMappingSchema),
    /** The service's primary container port; null when it declares none. */
    primaryPort: z.number().int().nullable(),
    desiredReplicas: z.number().int().nonnegative(),
    containers: z.array(serviceComponentContainerSchema),
    /**
     * What the runtime can attribute: containers belong to the SERVICE. It reports processes
     * per container, never per declared process name, so no row names a process.
     */
    association: z.literal('service'),
    notChecked: z.array(z.enum(['containers'])),
    denied: z.array(z.enum(['containers'])),
    generatedAt: z.string(),
})
export type ServiceComponentsView = z.output<typeof serviceComponentsViewSchema>

// ─── Procedures ─────────────────────────────────────────────────────────────

const serviceHealthOps = standard.zod(serviceHealthViewSchema, 'serviceHealth')
const serviceComponentsOps = standard.zod(
    serviceComponentsViewSchema,
    'serviceHealthComponents'
)

export const serviceHealthViewContract = serviceHealthOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary(
        'Declared health check, current container health and recent outcomes'
    )
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}/health`)
    )
    .output(serviceHealthViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceHealthComponentsContract = serviceComponentsOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Processes, port mappings and containers of a service')
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceIdSchema)}/components`
        )
    )
    .output(serviceComponentsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceHealthContract = oc.router({
    health: serviceHealthViewContract,
    components: serviceHealthComponentsContract,
})

export type ServiceHealthContract = typeof serviceHealthContract
