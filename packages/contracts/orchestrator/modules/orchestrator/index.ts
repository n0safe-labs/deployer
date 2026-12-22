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

/** The managed-web supervisor as the orchestrator sees it. `/platform/managed-web/*`
 *  stays a fleet surface; fleet asks the orchestrator for the process state and
 *  the converge action, because the orchestrator is the supervisor host. */
export const managedWebSupervisorStateSchema = z.object({
    state: z.string().nullable(),
    healthy: z.boolean().nullable(),
    detail: z.string().nullable(),
})
export type ManagedWebSupervisorState = z.output<
    typeof managedWebSupervisorStateSchema
>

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

const managedWebSupervisorStateOps = standard.zod(
    managedWebSupervisorStateSchema,
    'managedWebSupervisorState'
)
const managedWebSupervisorConvergeOps = standard.zod(
    managedWebSupervisorStateSchema,
    'managedWebSupervisorConverge'
)

export const orchestratorManagedWebSupervisorStateContract =
    managedWebSupervisorStateOps
        .read()
        .path('/orchestrator/managed-web/supervisor')
        .input(z.object({}))
        .output(managedWebSupervisorStateSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const orchestratorManagedWebSupervisorConvergeContract =
    managedWebSupervisorConvergeOps
        .create()
        .path('/orchestrator/managed-web/supervisor/converge')
        .input(z.object({}))
        .output(managedWebSupervisorStateSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

// ─── Local lifecycle / upgrade ──────────────────────────────────────────────
// These are the CLI's mutating lifecycle procedures. They require the local
// control token (`x-deployer-control`) and are never exposed by the relay.

export const orchestratorLifecycleResultSchema = z.object({
    ok: z.boolean(),
    detail: z.string().optional(),
    services: z.array(z.string()).default([]),
})
export type OrchestratorLifecycleResult = z.output<
    typeof orchestratorLifecycleResultSchema
>

export const orchestratorUpgradeImageSchema = z.object({
    key: z.string(),
    ref: z.string(),
    /** Manifest version for this image, when the CLI resolved one. */
    version: z.string().optional(),
})
export type OrchestratorUpgradeImage = z.output<
    typeof orchestratorUpgradeImageSchema
>

/** One service an upgrade plan targets, with the migration its version needs. */
export const orchestratorUpgradeServiceSchema = z.object({
    name: z.string(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    image: z.string(),
    migration: z.string().nullable(),
})
export type OrchestratorUpgradeService = z.output<
    typeof orchestratorUpgradeServiceSchema
>

/** One service of a deployed release. */
export const orchestratorDeployedServiceSchema = z.object({
    name: z.string(),
    version: z.string(),
    image: z.string(),
})
export type OrchestratorDeployedService = z.output<
    typeof orchestratorDeployedServiceSchema
>

export const orchestratorUpgradeStatusSchema = z.object({
    status: z.enum([
        'idle',
        'planned',
        'backup_verified',
        'orchestrator_replaced',
        'tier_rolling',
        'agent_rolling',
        'succeeded',
        'rolled_back',
        'failed',
    ]),
    currentVersion: z.string().nullable(),
    targetVersion: z.string().nullable(),
    operationId: z.string().nullable(),
    detail: z.string().nullable().optional(),
    /** Release recorded in `deployed_release`; null before the first upgrade. */
    deployedReleaseVersion: z.string().nullable().optional(),
    /** Services of that release, as `deployed_release.services_json` holds them. */
    deployedServices: z.array(orchestratorDeployedServiceSchema).optional(),
})

const lifecycleResultOps = standard.zod(
    orchestratorLifecycleResultSchema,
    'orchestratorLifecycleResult'
)
const upgradeStatusOps = standard.zod(
    orchestratorUpgradeStatusSchema,
    'orchestratorUpgradeStatus'
)

export const orchestratorQuiesceContract = lifecycleResultOps
    .create()
    .path('/orchestrator/quiesce')
    .input(
        z.object({
            drain: z.boolean().optional(),
            timeoutMs: z.number().int().positive().optional(),
        })
    )
    .output(orchestratorLifecycleResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorResumeContract = statusOps
    .create()
    .path('/orchestrator/resume')
    .input(z.object({ activateNode: z.boolean().optional() }))
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorUpgradePlanContract = z.object({
    planId: z.string(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    imageSource: z.enum(['registry', 'local-build']),
    images: z.array(orchestratorUpgradeImageSchema),
    services: z.array(orchestratorUpgradeServiceSchema),
})
const upgradePlanOps = standard.zod(
    orchestratorUpgradePlanContract,
    'orchestratorUpgradePlan'
)
export const orchestratorUpgradePlanProcedure = upgradePlanOps
    .create()
    .path('/orchestrator/upgrade/plan')
    .input(
        z.object({
            targetVersion: z.string().optional(),
            imageSource: z.enum(['registry', 'local-build']).optional(),
            /** The resolved image map, supplied by the CLI that verified the manifest. */
            images: z.array(orchestratorUpgradeImageSchema).optional(),
            /** The version the orchestrator is actually running. */
            currentVersion: z.string().nullable().optional(),
        })
    )
    .output(orchestratorUpgradePlanContract)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorUpgradeBeginContract = upgradeStatusOps
    .create()
    .path('/orchestrator/upgrade/begin')
    .input(
        z.object({
            planId: z.string().min(1),
            backupVerified: z.boolean().optional(),
        })
    )
    .output(orchestratorUpgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorUpgradeApplyContract = upgradeStatusOps
    .create()
    .path('/orchestrator/upgrade/apply')
    .input(z.object({ operationId: z.string().min(1) }))
    .output(orchestratorUpgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorUpgradeStatusContract = upgradeStatusOps
    .list()
    .path('/orchestrator/upgrade/status')
    .input(z.object({}))
    .output(orchestratorUpgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorUpgradeRollbackContract = upgradeStatusOps
    .create()
    .path('/orchestrator/upgrade/rollback')
    .input(z.object({ operationId: z.string().min(1) }))
    .output(orchestratorUpgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorPlatformLogEventSchema = z.union([
    z.object({
        type: z.literal('line'),
        service: z.string(),
        line: z.string(),
        stream: z.enum(['stdout', 'stderr']),
        /** The node the line came from, when the service has replicas on more than one node. */
        node: z.string().optional(),
    }),
    z.object({
        type: z.literal('ended'),
        service: z.string(),
        reason: z.string().optional(),
    }),
])
export type OrchestratorPlatformLogEvent = z.output<
    typeof orchestratorPlatformLogEventSchema
>

const platformLogsOps = standard.zod(
    orchestratorPlatformLogEventSchema,
    'orchestratorPlatformLog'
)

export const orchestratorPlatformLogsContract = platformLogsOps
    .list()
    .path('/orchestrator/services/logs')
    .input((b) =>
        b.query(
            z.object({
                service: z.string().min(1),
                follow: z.coerce.boolean().optional(),
                tail: z.coerce.number().int().min(1).max(5000).optional(),
                since: z.string().min(1).optional(),
            })
        )
    )
    .output((b) => b.observable(orchestratorPlatformLogEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorRestartServiceContract = lifecycleResultOps
    .create()
    .path('/orchestrator/services/restart')
    .input(z.object({ service: z.string().min(1) }))
    .output(orchestratorLifecycleResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Pull-by-agent canary self-upgrade ──────────────────────────────────────

export const canaryReleaseTargetPayloadSchema = z.object({
    version: z.string().min(1),
    channel: z.string().min(1),
    manifestUrl: z.string().min(1),
    manifestDigest: z.string().min(1),
    agentImage: z.string().min(1),
    agentDigest: z.string().min(1),
    schemaGlobal: z.string().min(1),
    schemaLocal: z.number().int().nonnegative(),
    minAppVersion: z.string().min(1),
    previousVersion: z.string().min(1),
    rolloutId: z.string().min(1),
    issuedAt: z.string().min(1),
    expiresAt: z.string().min(1),
})
export type CanaryReleaseTargetPayloadContract = z.output<
    typeof canaryReleaseTargetPayloadSchema
>

export const canaryUpgradePrepareInputSchema = z.object({
    targetVersion: z.string().min(1),
    channel: z.string().min(1),
    currentVersion: z.string().min(1),
    previousVersion: z.string().min(1),
    previousTarget: canaryReleaseTargetPayloadSchema,
    manifestUrl: z.string().min(1),
    manifestDigest: z.string().min(1),
    agentImage: z.string().min(1),
    agentDigest: z.string().min(1),
    schemaGlobal: z.string().min(1),
    schemaLocal: z.number().int().nonnegative(),
    minAppVersion: z.string().min(1),
    agentIds: z.array(z.string().min(1)).min(1),
    canaryNodeId: z.string().min(1),
    soakMs: z.number().int().positive(),
    issuedAt: z.string().optional(),
    expiresAt: z.string().optional(),
    rollbackAuthorizedAt: z.string().optional(),
    rollbackExpiresAt: z.string().optional(),
})
export type CanaryUpgradePrepareInputContract = z.output<
    typeof canaryUpgradePrepareInputSchema
>

export const canaryStartInputSchema = z.object({
    rolloutId: z.string().min(1),
})

export const canaryReportAgentStatusInputSchema = z.object({
    rolloutId: z.string().min(1),
    nodeId: z.string().min(1),
    status: z.enum(['pulling', 'pulled', 'healthy', 'failed']),
    version: z.string().min(1),
})

export const canaryCompleteSoakInputSchema = z.object({
    rolloutId: z.string().min(1),
})

export const canaryRollbackInputSchema = z.object({
    rolloutId: z.string().min(1),
})

export const canaryReportInputSchema = z.object({
    rolloutId: z.string().min(1),
})

export const canaryAgentStepSchema = z.object({
    id: z.string(),
    rolloutId: z.string(),
    nodeId: z.string(),
    wave: z.enum(['canary', 'agents']),
    status: z.enum([
        'pending',
        'target_published',
        'pulling',
        'pulled',
        'healthy',
        'failed',
        'rolled_back',
    ]),
    fromVersion: z.string().nullable(),
    toVersion: z.string(),
    detail: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const canaryRolloutStatusSchema = z.object({
    status: z.enum([
        'idle',
        'planned',
        'control_plane_rolling',
        'canary_published',
        'canary_soaking',
        'remaining_agents_rolling',
        'succeeded',
        'rolled_back',
        'failed',
    ]),
    rolloutId: z.string().nullable(),
    targetVersion: z.string().nullable(),
    channel: z.string().nullable(),
    previousVersion: z.string().nullable(),
    canaryNodeId: z.string().nullable(),
    soakStartedAt: z.string().nullable(),
    soakEndsAt: z.string().nullable(),
    failureCode: z.string().nullable(),
    failureReason: z.string().nullable(),
    steps: z.array(canaryAgentStepSchema),
})

export const canaryUpgradeEventSchema = z.object({
    id: z.string(),
    rolloutId: z.string(),
    seq: z.number().int(),
    at: z.string(),
    kind: z.string(),
    detailJson: z.record(z.string(), z.unknown()).nullable(),
})

export const canaryRollbackAuthMetadataSchema = z.object({
    rolloutId: z.string(),
    previousVersion: z.string(),
    previousTargetVersion: z.string(),
    authorizedAt: z.string(),
    expiresAt: z.string(),
    keyId: z.string(),
})

export const canarySignedTargetMetadataSchema = z.object({
    version: z.string(),
    channel: z.string(),
    keyId: z.string(),
    issuedAt: z.string(),
    expiresAt: z.string(),
})

export const canaryRolloutReportSchema = z.object({
    rolloutId: z.string(),
    status: z.enum([
        'planned',
        'control_plane_rolling',
        'canary_published',
        'canary_soaking',
        'remaining_agents_rolling',
        'succeeded',
        'rolled_back',
        'failed',
    ]),
    targetVersion: z.string(),
    channel: z.string(),
    previousVersion: z.string().nullable(),
    canaryNodeId: z.string(),
    soakMs: z.number().int(),
    soakStartedAt: z.string().nullable(),
    soakEndsAt: z.string().nullable(),
    failureCode: z.string().nullable(),
    failureReason: z.string().nullable(),
    preflight: z.record(z.string(), z.unknown()),
    rolloutOrder: z.object({
        canary: z.array(z.string()),
        remaining: z.array(z.string()),
    }),
    signedTarget: canarySignedTargetMetadataSchema,
    rollbackAuthorization: canaryRollbackAuthMetadataSchema.nullable(),
    steps: z.array(canaryAgentStepSchema),
    events: z.array(canaryUpgradeEventSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})

const canaryPrepareOps = standard.zod(
    canaryRolloutStatusSchema,
    'orchestratorCanaryPrepare'
)
const canaryStartOps = standard.zod(
    canaryRolloutStatusSchema,
    'orchestratorCanaryStart'
)
const canaryReportAgentStatusOps = standard.zod(
    canaryRolloutStatusSchema,
    'orchestratorCanaryReportAgentStatus'
)
const canaryCompleteSoakOps = standard.zod(
    canaryRolloutStatusSchema,
    'orchestratorCanaryCompleteSoak'
)
const canaryRollbackOps = standard.zod(
    canaryRolloutStatusSchema,
    'orchestratorCanaryRollback'
)
const canaryStatusOps = standard.zod(
    canaryRolloutStatusSchema,
    'orchestratorCanaryStatus'
)
const canaryReportOps = standard.zod(
    canaryRolloutReportSchema,
    'orchestratorCanaryReport'
)

export const orchestratorCanaryPrepareContract = canaryPrepareOps
    .create()
    .path('/orchestrator/upgrade/canary/prepare')
    .input(canaryUpgradePrepareInputSchema)
    .output(canaryRolloutStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorCanaryStartContract = canaryStartOps
    .create()
    .path('/orchestrator/upgrade/canary/start')
    .input(canaryStartInputSchema)
    .output(canaryRolloutStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorCanaryReportAgentStatusContract =
    canaryReportAgentStatusOps
        .create()
        .path('/orchestrator/upgrade/canary/agent-status')
        .input(canaryReportAgentStatusInputSchema)
        .output(canaryRolloutStatusSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const orchestratorCanaryCompleteSoakContract = canaryCompleteSoakOps
    .create()
    .path('/orchestrator/upgrade/canary/soak/complete')
    .input(canaryCompleteSoakInputSchema)
    .output(canaryRolloutStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorCanaryRollbackContract = canaryRollbackOps
    .create()
    .path('/orchestrator/upgrade/canary/rollback')
    .input(canaryRollbackInputSchema)
    .output(canaryRolloutStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorCanaryStatusContract = canaryStatusOps
    .list()
    .path('/orchestrator/upgrade/canary/status')
    .input(z.object({}))
    .output(canaryRolloutStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorCanaryReportContract = canaryReportOps
    .create()
    .path('/orchestrator/upgrade/canary/report')
    .input(canaryReportInputSchema)
    .output(canaryRolloutReportSchema)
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
    managedWebSupervisor: orchestratorManagedWebSupervisorStateContract,
    managedWebSupervisorConverge:
        orchestratorManagedWebSupervisorConvergeContract,
    quiesce: orchestratorQuiesceContract,
    resume: orchestratorResumeContract,
    upgradePlan: orchestratorUpgradePlanProcedure,
    upgradeBegin: orchestratorUpgradeBeginContract,
    upgradeApply: orchestratorUpgradeApplyContract,
    upgradeStatus: orchestratorUpgradeStatusContract,
    upgradeRollback: orchestratorUpgradeRollbackContract,
    canaryPrepare: orchestratorCanaryPrepareContract,
    canaryStart: orchestratorCanaryStartContract,
    canaryReportAgentStatus: orchestratorCanaryReportAgentStatusContract,
    canaryCompleteSoak: orchestratorCanaryCompleteSoakContract,
    canaryRollback: orchestratorCanaryRollbackContract,
    canaryStatus: orchestratorCanaryStatusContract,
    canaryReport: orchestratorCanaryReportContract,
    restartPlatformService: orchestratorRestartServiceContract,
    platformLogs: orchestratorPlatformLogsContract,
})

export type OrchestratorContract = typeof orchestratorContract
