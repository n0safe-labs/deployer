import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const orchestratorPhaseSchema = z.enum([
    'inactive',
    'collecting',
    'clustering',
    'launching',
    'ready',
    'running',
    'recovering',
    'failed',
])

export const orchestratorStatusSchema = z.object({
    mode: z.enum(['compose', 'swarm']),
    phase: orchestratorPhaseSchema,
    setupState: z.string(),
    detail: z.string().nullable().optional(),
})

export const orchestratorGateInputSchema = z.object({
    service: z.string().min(1),
})

const managedWebSchema = z.boolean().nullable().optional()

export const orchestratorProvisionInputSchema = z.object({
    /** The operator's dashboard answer, when the wizard collected one. */
    managedWeb: managedWebSchema,
})

export const orchestratorProvisionOutputSchema = z.object({
    /** Where the BFF answers on the platform overlay. */
    apiUrl: z.string(),
    /** Every app the tier converged, in schedule order. */
    services: z.array(z.string()),
})

export const orchestratorGateOutputSchema = z.object({
    allowed: z.boolean(),
    phase: orchestratorPhaseSchema,
    reason: z.string().optional(),
    code: z
        .enum([
            'unconfigured',
            'failed',
            'recovering',
            'unknown-resource',
            'not-yet',
            'already-configured',
        ])
        .optional(),
})

// ─── Platform services ──────────────────────────────────────────────────────

/** What a platform service is for. Decided once, on the orchestrator, so no client guesses it from a name. */
export const platformServiceRoleSchema = z.enum([
    'control-plane',
    'edge',
    'data',
    'interface',
    'mesh',
    'tooling',
])

export const platformProcessHealthSchema = z.enum([
    'healthy',
    'unhealthy',
    'starting',
    'none',
])

export const platformProcessPortSchema = z.object({
    /** The port inside the container. */
    container: z.number(),
    /** The port published on the host; null when the port is not published. */
    published: z.number().nullable(),
    protocol: z.enum(['tcp', 'udp']),
})

/** One replica of a service, as the engine this orchestrator mounts reports it. */
export const platformProcessSchema = z.object({
    id: z.string(),
    /** The container's name (a swarm task is `<service>.<slot>.<task id>`). */
    name: z.string(),
    /** The engine's state: running, restarting, exited, ... */
    state: z.string(),
    health: platformProcessHealthSchema,
    image: z.string().nullable(),
    /** Null when the engine did not inspect the container. */
    restartCount: z.number().nullable(),
    startedAt: z.string().nullable(),
    ports: z.array(platformProcessPortSchema),
})

export const platformDependencySchema = z.object({
    /** The `name` of the service this one depends on. */
    service: z.string(),
    label: z.string(),
    kind: z.enum(['http', 'database', 'cache', 'mesh', 'socket', 'route']),
})

export const platformServiceSchema = z.object({
    /** The catalog name: `fleet`, `runtime`, `bff`. */
    name: z.string(),
    /** The engine's service name, which is also its DNS name (`svc-fleet`, plus `-<prefix>` on a prefixed deployment). */
    engineName: z.string(),
    /** Where peers dial it: `http://svc-fleet:3104`. */
    address: z.string(),
    port: z.number(),
    role: platformServiceRoleSchema,
    description: z.string(),
    /**
     * Replicas the engine is told to keep; null outside a swarm or when the engine did not answer
     * (the orchestrator does not state a count it did not read).
     */
    desiredReplicas: z.number().nullable(),
    /** Tasks running cluster-wide; null outside a swarm or when the engine did not answer. */
    runningReplicas: z.number().nullable(),
    /** Edges this service is configured to use, from the tier's own provisioning. */
    dependsOn: z.array(platformDependencySchema),
    /** Replicas on THIS node's engine. Empty with `engine` in `notChecked` means unknown, not stopped. */
    processes: z.array(platformProcessSchema),
})

export const orchestratorServicesSchema = z.object({
    mode: z.enum(['compose', 'swarm']),
    services: z.array(platformServiceSchema),
    /** Sources that did not answer: `engine` (containers of this node), `swarm` (service and task counts). */
    notChecked: z.array(z.enum(['engine', 'swarm'])),
    generatedAt: z.string(),
})
export type OrchestratorServices = z.output<typeof orchestratorServicesSchema>
export type PlatformService = z.output<typeof platformServiceSchema>
export type PlatformProcess = z.output<typeof platformProcessSchema>

const statusOps = standard.zod(orchestratorStatusSchema, 'orchestratorStatus')
const gateOps = standard.zod(orchestratorGateOutputSchema, 'orchestratorGate')
const servicesOps = standard.zod(
    orchestratorServicesSchema,
    'orchestratorServices'
)
const provisionOps = standard.zod(
    orchestratorProvisionOutputSchema,
    'orchestratorProvision'
)

export const orchestratorStatusContract = statusOps
    .list()
    .path('/orchestrator/status')
    .input(z.object({}))
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorServicesContract = servicesOps
    .list()
    .path('/orchestrator/services')
    .input(z.object({}))
    .output(orchestratorServicesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorGateContract = gateOps
    .list()
    .path('/orchestrator/gate')
    .input((b) => b.query(orchestratorGateInputSchema))
    .output(orchestratorGateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorBootContract = statusOps
    .create()
    .path('/orchestrator/boot')
    .input(z.object({}))
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorHandoverContract = statusOps
    .create()
    .path('/orchestrator/handover')
    .input(
        z.object({
            setupState: z
                .enum(['not_started', 'setup_in_progress', 'setup_done'])
                .optional(),
            /** Carried through to provisioning; `null` means the wizard never asked. */
            managedWeb: managedWebSchema,
        })
    )
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorProvisionContract = provisionOps
    .create()
    .path('/orchestrator/provision')
    .input(orchestratorProvisionInputSchema)
    .output(orchestratorProvisionOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorAdvanceContract = statusOps
    .create()
    .path('/orchestrator/phase')
    .input(
        z.object({
            phase: orchestratorPhaseSchema,
            detail: z.string().optional(),
        })
    )
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorContract = oc.router({
    status: orchestratorStatusContract,
    services: orchestratorServicesContract,
    gate: orchestratorGateContract,
    boot: orchestratorBootContract,
    handover: orchestratorHandoverContract,
    provision: orchestratorProvisionContract,
    advance: orchestratorAdvanceContract,
})

export type OrchestratorContract = typeof orchestratorContract
