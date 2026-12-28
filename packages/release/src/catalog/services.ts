import type { PlatformImageKey } from '../manifest/manifest'

type PlatformServiceEntry = {
    readonly name: string
    readonly imageKey: PlatformImageKey
    /** The Compose variable that carries this service's own version. */
    readonly versionEnv: string
    /** The orchestrator schedules the service in the tier; it is not Compose-scheduled. */
    readonly scheduled: boolean
    /** The service owns a database whose migrations the upgrade runs before the rollout. */
    readonly database: boolean
}

/**
 * The upgradeable platform services in rollout order. Health and identity go first because
 * every later service depends on them; the orchestrator goes last because it schedules the
 * rest and cannot replace itself mid-rollout.
 */
export const PLATFORM_SERVICE_CATALOG = [
    {
        name: 'health',
        imageKey: 'health',
        versionEnv: 'DEPLOYER_SVC_HEALTH_VERSION',
        scheduled: true,
        database: true,
    },
    {
        name: 'identity',
        imageKey: 'identity',
        versionEnv: 'DEPLOYER_SVC_IDENTITY_VERSION',
        scheduled: true,
        database: true,
    },
    {
        name: 'project',
        imageKey: 'project',
        versionEnv: 'DEPLOYER_SVC_PROJECT_VERSION',
        scheduled: true,
        database: true,
    },
    {
        name: 'fleet',
        imageKey: 'fleet',
        versionEnv: 'DEPLOYER_SVC_FLEET_VERSION',
        scheduled: true,
        database: true,
    },
    {
        name: 'runtime',
        imageKey: 'runtime',
        versionEnv: 'DEPLOYER_SVC_RUNTIME_VERSION',
        scheduled: true,
        database: true,
    },
    {
        name: 'jobs',
        imageKey: 'jobs',
        versionEnv: 'DEPLOYER_SVC_JOBS_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'agent',
        imageKey: 'agent',
        versionEnv: 'DEPLOYER_SVC_AGENT_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'execution-worker',
        imageKey: 'workerExecution',
        versionEnv: 'DEPLOYER_WORKER_EXECUTION_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'delivery-worker',
        imageKey: 'workerDelivery',
        versionEnv: 'DEPLOYER_WORKER_DELIVERY_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'maintenance-worker',
        imageKey: 'workerMaintenance',
        versionEnv: 'DEPLOYER_WORKER_MAINTENANCE_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'reconciliation-worker',
        imageKey: 'workerReconciliation',
        versionEnv: 'DEPLOYER_WORKER_RECONCILIATION_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'bff',
        imageKey: 'bff',
        versionEnv: 'DEPLOYER_BFF_VERSION',
        scheduled: true,
        database: false,
    },
    {
        name: 'orchestrator',
        imageKey: 'orchestrator',
        versionEnv: 'DEPLOYER_SVC_ORCHESTRATOR_VERSION',
        scheduled: false,
        database: false,
    },
] as const satisfies readonly PlatformServiceEntry[]

export type PlatformServiceName =
    (typeof PLATFORM_SERVICE_CATALOG)[number]['name']

export type PlatformService = (typeof PLATFORM_SERVICE_CATALOG)[number]

/** The service names in rollout order. */
export const PLATFORM_SERVICE_ROLLOUT: readonly PlatformServiceName[] =
    PLATFORM_SERVICE_CATALOG.map((service) => service.name)

export const platformService = (name: PlatformServiceName): PlatformService => {
    const entry = PLATFORM_SERVICE_CATALOG.find(
        (service) => service.name === name
    )
    if (entry === undefined)
        throw new Error(`Unknown platform service '${name}'`)
    return entry
}
