import {
    RUNTIME_RUNNER_KINDS,
    type DeploymentObservabilityContext,
    type DeploymentStrategyOptions,
    type RuntimeRunnerOptions,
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
 * DEPLOY-069/PROJ-047: the SERVICE's saved health-check settings, resolved at
 * plan time (`services.health_check_*` → release manifest → runner). Defaults are
 * the DB defaults: HTTP GET on http://127.0.0.1, path `/health`, every 30 s with a
 * 10 s timeout, 3 retries and no start period.
 */
export type ServiceHealthCheckConfig = {
    /** Probe path on the container port, leading slash included. */
    path: string
    /** Probe port: the dedicated probe port, else the service port; null = no probe. */
    port: number | null
    intervalSeconds: number
    timeoutSeconds: number
    retries: number
    /** HTTP method of the probe (ignored when `command` is set). */
    method: 'GET' | 'HEAD' | 'POST'
    /** HTTP scheme of the probe (ignored when `command` is set). */
    scheme: 'http' | 'https'
    /** Host the probe targets; loopback unless the service says otherwise. */
    host: string
    /** Grace period before failed probes count (`StartPeriod`), in seconds. */
    startPeriodSeconds: number
    /** Required HTTP status; null accepts any 2xx. */
    expectedStatus: number | null
    /** Required response-body substring; null checks only the status. */
    expectedText: string | null
    /** Shell command run in the container instead of the HTTP probe. */
    command: string | null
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
    /** A Kubernetes Deployment reached its available-replica target (readiness probes included). */
    | 'kubernetes_rollout'
    /** A Nomad deployment/allocation reached its healthy target. */
    | 'nomad_allocation'

/** The externally reachable backend a runner publishes instead of a Docker container. */
export type RuntimeRouteTarget = {
    readonly kind: 'url'
    /** Absolute http/https URL, no credentials (validated by `routeUrlSchema`). */
    readonly url: string
}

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

/**
 * C10: the boundary network the workload joins, resolved from the group settings at trigger
 * time. `egress` is the mode the runner enforces at network creation; the interface and the
 * static destinations are resolved values, never environment lookups inside the runner.
 */
export type RuntimeWorkloadNetworkSettings = {
    readonly egress: {
        readonly mode: 'platform' | 'static' | 'none'
        readonly interfaceName: string
        readonly subnet: string | null
        readonly staticDestinations: readonly string[]
        readonly dnsResolvers: readonly string[]
    }
    readonly range: string | null
    readonly dnsSuffix: string | null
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
    /** C10: the workload boundary and its egress mode. */
    network?: RuntimeWorkloadNetworkSettings | null
    /**
     * The service's own published port. Separate from the probe port: a service
     * may save a dedicated health-check port, and a URL route target must publish
     * the SERVICE port, not the probe's.
     */
    servicePort?: number | null
    cpuShares?: number
    memoryLimitBytes?: number
    /** PROJ-042: the reservation the scheduler counts, when it differs from the cap. */
    cpuReservationShares?: number
    memoryReservationBytes?: number
    /** PROJ-042: the saved task restart policy and the cap that parks a crash loop. */
    restartPolicy?: 'none' | 'on-failure' | 'any'
    restartMaxAttempts?: number
    restartDelaySeconds?: number
    /** PROJ-042: shutdown grace a task gets before it is killed. */
    stopGraceSeconds?: number
    /** Rolling-update shape a scheduler-backed runner uses. */
    updateParallelism?: number
    updateDelayMs?: number
    updateOrder?: 'start-first' | 'stop-first'
    updateFailureAction?: 'rollback' | 'pause' | 'continue'
    updateMonitorMs?: number
    updateMaxFailureRatio?: number
    /** Scheduler placement resolved from the service settings. */
    placement?: {
        readonly constraints: readonly string[]
        readonly strategy?: 'spread' | 'none'
        readonly regions?: readonly string[]
        readonly allowCrossRegionFailover?: boolean
    }
    /** Extra container ports and optional node ports the deployment publishes. */
    portMappings?: readonly {
        readonly containerPort: number
        readonly hostPort?: number
        readonly protocol: 'tcp' | 'udp'
    }[]
    /** User-declared mounts (named volumes or host paths), beside the platform storage binding. */
    mounts?: readonly {
        readonly type: 'volume' | 'bind' | 'tmpfs'
        readonly source: string
        readonly target: string
        readonly readOnly?: boolean
    }[]
    /** Replica count resolved from the service config (DEPLOY-060); swarm honours it, a single container cannot. */
    replicas?: number
    networkMode?: string
    /**
     * The rollout strategy the resolver sealed for THIS environment. Every runner
     * receives it; the docker runner implements recreate / rolling / blue-green /
     * canary and fails a mode it cannot honour instead of silently rolling.
     */
    deploymentStrategy?: DeploymentStrategyOptions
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
    /**
     * Where the platform ingress should send this deployment's traffic when the runner
     * created no Docker container (Kubernetes Service URL, Nomad service address). The
     * route source prefers this over the container target.
     */
    routeTarget?: RuntimeRouteTarget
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

export const DEPLOYMENT_RUNTIME_RUNNER_TYPES = RUNTIME_RUNNER_KINDS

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
    /**
     * Measured dev-session facts (D04), read by the dev-session runner probe
     * (`runners/dev-session-capability.ts`). Optional and unset by every
     * runner today: a fact is set only where that runner's own code proves
     * it (an exec path into the workload, isolation from production
     * traffic); absent means unproven, never assumed.
     */
    readonly capabilities?: {
        readonly execSupported?: boolean
        readonly isolationSupported?: boolean
        readonly devSessionsSupported?: boolean
    }
    readonly executeRuntime: (
        input: RuntimeExecutionInput
    ) => Effect.Effect<RuntimeExecutionResult, unknown, R>
}
