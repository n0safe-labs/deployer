import type {
    DeploymentObservabilityContext,
    RuntimeRunnerOptions,
} from '@deployer/contracts-entities'

import type { DeploymentStorageBinding } from '../deployment/storage/base/storage-provider.interface'
import type { Effect } from 'effect'

export type BuildArtifactResult = {
    containerImage: string | null
    containerName: string | null
    artifactDigest: string | null
    artifactSizeBytes: number | null
    buildLogsUrl: string | null
}

export type HealthGateConfig = {
    maxRetries: number
    retryIntervalMs: number
}

/**
 * DEPLOY-069: the SERVICE's saved health-check settings, resolved at plan time
 * (`services.health_check_*` → release manifest → runner). Defaults are the DB
 * defaults: path `/health`, interval 30 s, timeout 10 s, retries 3.
 */
export type ServiceHealthCheckConfig = {
    /** Probe path on the container port, leading slash included. */
    path: string
    /** Container port the probe targets; null when the service declares no port. */
    port: number | null
    intervalSeconds: number
    timeoutSeconds: number
    retries: number
}

/**
 * What the readiness gate ACTUALLY verified (DEPLOY-070). The workflow logs this
 * instead of assuming every deploy passed a health probe.
 */
export type HealthGateMode =
    /** A GET of `healthCheckUrl` answered 2xx. */
    | 'http'
    /** The container's own Docker healthcheck reported healthy. */
    | 'container_healthcheck'
    /** The container is up; no endpoint probe ran. */
    | 'container_running'
    /** Swarm tasks converged (their Docker healthcheck, when configured, said healthy). */
    | 'swarm_task'

export type HealthGateResult = {
    passed: boolean
    mode: HealthGateMode
    containerId: string
    /** The endpoint that was probed, when one was. */
    healthCheckUrl: string | null
    /** Probe path the workload healthcheck uses; null when none is configured. */
    healthCheckPath: string | null
    maxRetries: number
    retryIntervalMs: number
    verifiedAt: string
}

export type RuntimeExecutorOptions = {
    labels?: Record<string, string>
    startupCommand?: string
    environmentVariables?: Record<string, string>
    /** Swarm secret names to mount (default path `/run/secrets/<name>`); only the swarm runner reads them. */
    secretRefs?: string[]
    /** Swarm config names to mount (default path `/run/secrets/<name>`). */
    configRefs?: string[]
}

export type RuntimeConvergenceConfig = {
    traefikSyncMaxAttempts: number
    retryBaseDelayMs: number
}

export type RuntimeDeploymentContext = {
    deploymentId: string
    serviceId: string
    projectId?: string | null
    /** Deployment environment; the docker runner uses it to scope old-container cleanup. */
    environment?: string | null
    deploymentContainerName: string | null
    deploymentContainerImage: string | null
    healthCheckUrl: string | null
    cpuShares?: number
    memoryLimitBytes?: number
    /** Replica count resolved from the service config (DEPLOY-060); swarm honours it, a single container cannot. */
    replicas?: number
    networkMode?: string
}

/** Derived from the SSOT discriminated union (entities/deployment/runtime-runner-options.schema.ts). */
export type RuntimeRunnerExecutionOptions = RuntimeRunnerOptions

export type RuntimeExecutionInput = {
    deployment: RuntimeDeploymentContext
    artifact: BuildArtifactResult
    healthGateConfig: HealthGateConfig
    /** DEPLOY-069: the service's saved health check. Absent means the legacy URL-only gate. */
    healthCheck?: ServiceHealthCheckConfig | null
    runtimeRunnerOptions?: RuntimeRunnerExecutionOptions
    executorOptions?: RuntimeExecutorOptions
    convergenceConfig?: RuntimeConvergenceConfig
    storageBinding?: DeploymentStorageBinding | null
    observability?: DeploymentObservabilityContext | null
}

export type RuntimeExecutionResult = {
    containerId: string
    containerName: string
    containerImage: string
    /**
     * DEPLOY-005: the digest of the image the runner actually started — the repo digest the engine
     * reports after the pull, or the digest the reference already pinned. Omitted when the runner
     * has no way to know it.
     */
    imageDigest?: string | null
    /** Swarm services resolve to a service id/name + tasks instead of a plain container. */
    serviceId?: string | null
    serviceName?: string | null
    taskIds?: string[]
    routeVerification: {
        applied: boolean
        syncResult: {
            configId: string
            configName: string
            action: string
            message: string
            syncedAt: string | null
        }
        healthSummary: unknown
        attempts: number
        verifiedAt: string
    }
    healthGate: HealthGateResult
    managedRuntime?: {
        managedBy: 'deployment_service' | 'orphan'
        managedReason: string
        deploymentId: string | null
        serviceId: string | null
        projectId: string | null
        imageRef: string
        networkMode: string | null
        labels: Record<string, string>
    }
}

export const DEPLOYMENT_RUNTIME_RUNNER_TYPES = [
    'docker',
    'dockerfile',
    'docker_compose',
    'nixpacks',
    'buildpack',
    'railpack',
    'static',
    'swarm',
] as const

export type DeploymentRuntimeRunnerType =
    (typeof DEPLOYMENT_RUNTIME_RUNNER_TYPES)[number]

/**
 * A runner turns a prepared artifact into a running workload. It fails with a `Runtime*` domain
 * error for a refusal it can name, and with whatever the daemon or cluster threw otherwise. `R` is what it
 * yields while running (the docker engine, the cluster, ...): the runner is a constant, its dependencies are
 * read from the Effect context when it runs.
 */
export type DeploymentRuntimeRunner<R = never> = {
    readonly runnerType: DeploymentRuntimeRunnerType
    readonly executeRuntime: (
        input: RuntimeExecutionInput
    ) => Effect.Effect<RuntimeExecutionResult, unknown, R>
}
