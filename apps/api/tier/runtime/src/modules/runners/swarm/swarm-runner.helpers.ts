import type {
    DockerodeTaskSummary,
    SwarmServiceSpecInput,
    SwarmTaskStateCheck,
} from '@deployer/contracts-entities'
import {
    parsePlacementPolicyLabel,
    planRegionPlacement,
    toSwarmPlacement,
} from '@deployer/swarm'

import { requireObjectStoreBindingMetadata } from '../../deployment/storage/buckets/storage-binding-env/storage-binding-env'
import { assertExecutorLabelAllowed } from '../base/reserved-labels'

import type { FleetAdmissionWorkload } from '../../deployment/services/workload-token/deployment-fleet-admission.rules'
import type { RuntimeExecutionInput } from '../runtime-runner.interface'

/**
 * The swarm runner's pure decisions: what a task list means, where a workload may be scheduled,
 * and what its labels, env and storage become on the service spec. None of it touches the cluster.
 */

export function computeTaskStateCheck(
    tasks: DockerodeTaskSummary[],
    replicas: number
): SwarmTaskStateCheck {
    const runningCount = tasks.filter(
        (task) => task.Status.State === 'running'
    ).length
    const failedCount = tasks.filter(
        (task) =>
            task.Status.State === 'failed' || task.Status.State === 'rejected'
    ).length
    return {
        runningCount,
        failedCount,
        totalCount: tasks.length,
        ready:
            runningCount >= replicas &&
            failedCount === 0 &&
            tasks.length >= replicas,
    }
}

/**
 * The service name a swarm workload runs under.
 *
 * ── WHY (service, environment) AND NOT THE DEPLOYMENT ──────────────────────
 * A name that embeds the deployment id makes every deploy a NEW service: the
 * old one keeps its tasks, its VIP and its resources, and nothing ever updates
 * in place — so start-first, rollback and reaping cannot apply. Keying by the
 * service and its environment makes a redeploy an update of the SAME service,
 * which is what makes a rolling update possible at all.
 *
 * An explicit container name still wins: it is the operator's override.
 */
export function swarmServiceName(input: {
    readonly deploymentContainerName: string | null
    readonly serviceId: string
    readonly environment: string | null | undefined
}): string {
    if (
        input.deploymentContainerName !== null &&
        input.deploymentContainerName.trim().length > 0
    ) {
        return input.deploymentContainerName
    }
    const normalize = (value: string) =>
        value
            .toLowerCase()
            .replace(/[^a-z0-9-]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '')
    const service = normalize(input.serviceId).slice(0, 12) || 'service'
    const environment = normalize(input.environment ?? '') || 'default'
    return `deployer-${service}-${environment.slice(0, 12)}`
}

/**
 * The side service a swarm canary creates beside the stable one.
 *
 * A weighted Traefik route addresses both by SERVICE name, so the candidate is
 * a second service with the same spec under a deployment-scoped name. It is
 * removed when the ramp is promoted or aborted; the stable name never changes.
 */
export function swarmCanaryServiceName(
    serviceName: string,
    deploymentId: string
): string {
    const suffix = deploymentId
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 8)
    return `${serviceName}-canary-${suffix || 'run'}`
}

/**
 * Services of the SAME deployment service that this deploy has superseded: the
 * pre-stable-naming services (labelled with the service id) and any earlier
 * name for it. Reaping them is what keeps one workload per service.
 */
export function supersededServiceNames(input: {
    readonly currentName: string
    readonly serviceId: string
    readonly environment: string | null
    readonly services: readonly {
        ID?: string
        Spec?: { Name?: string; Labels?: Record<string, string> | null } | null
    }[]
}): string[] {
    return input.services
        .filter((service) => {
            const name = service.Spec?.Name
            if (typeof name !== 'string' || name === input.currentName) {
                return false
            }
            const labels = service.Spec?.Labels ?? {}
            return (
                labels['deployer.service_id'] === input.serviceId &&
                // NEVER touch another environment of the same service.
                labels['deployer.environment'] === (input.environment ?? '')
            )
        })
        .map((service) => service.Spec?.Name)
        .filter((name): name is string => typeof name === 'string')
}

/**
 * Best-effort host to verify against Traefik's swarm provider: derive from
 * the health-check URL host when it is a real hostname (not localhost/IP).
 * Returns null when there is nothing meaningful to probe.
 */
export function extractVerifyHost(input: RuntimeExecutionInput): string | null {
    const url = input.deployment.healthCheckUrl
    if (!url) {
        return null
    }
    try {
        const parsed = new URL(url)
        const host = parsed.hostname.toLowerCase()
        if (
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host === '::1' ||
            /^\d+\.\d+\.\d+\.\d+$/.test(host)
        ) {
            return null
        }
        return host
    } catch {
        return null
    }
}

/**
 * Placement resolution (P6): executor label `deployer.placement` maps to
 * Swarm constraints/preferences. Default = no constraints → user
 * workloads schedule on ALL nodes (managers included) — shared nodes.
 *
 * B05: a declared region set is planned by the fleet-aware planner, which
 * refuses multi-region placement without failover or a region the fleet does
 * not report. The refusal is returned, never swallowed; the runner fails the
 * deploy with it.
 */
export function resolvePlacement(input: RuntimeExecutionInput): {
    constraints: string[]
    preferences: { spreadDescriptor: string }[]
    refusal?: string
} {
    const policy = parsePlacementPolicyLabel(
        input.executorOptions?.labels?.['deployer.placement']
    )
    const declared = input.deployment.placement
    const fromLabel = toSwarmPlacement({
        policy,
        tenantId: input.deployment.projectId ?? undefined,
    })
    if (declared === undefined) return fromLabel

    const regions = declared.regions ?? []
    if (regions.length > 0) {
        // The sealed deployment manifest does not carry the live fleet, so
        // availability is checked by the fleet planner (and the console), not
        // invented here. Policy and replica coverage are checked here.
        const regionPlan = planRegionPlacement({
            policy,
            tenantId: input.deployment.projectId ?? undefined,
            regions,
            allowCrossRegionFailover: declared.allowCrossRegionFailover,
            replicas: input.deployment.replicas,
        })
        return {
            constraints: [
                ...new Set([
                    ...regionPlan.constraints,
                    ...declared.constraints,
                ]),
            ],
            preferences:
                declared.strategy === 'none' ? [] : regionPlan.preferences,
            ...(regionPlan.refusal === undefined
                ? {}
                : { refusal: regionPlan.refusal }),
        }
    }

    return {
        constraints: [
            ...new Set([...fromLabel.constraints, ...declared.constraints]),
        ],
        preferences: declared.strategy === 'none' ? [] : fromLabel.preferences,
    }
}

export function sanitizeExecutorLabels(
    labels?: Record<string, string>
): Record<string, string> {
    if (!labels) {
        return {}
    }
    const sanitized: Record<string, string> = {}
    for (const [key, value] of Object.entries(labels)) {
        if (key.length > 0 && value.length > 0) {
            assertExecutorLabelAllowed(key)
            sanitized[key] = value
        }
    }
    return sanitized
}

export function sanitizeEnvironmentVariables(
    environmentVariables?: Record<string, string>
): string[] {
    if (!environmentVariables) {
        return []
    }
    return Object.entries(environmentVariables)
        .filter(([key]) => key.length > 0)
        .map(([key, value]) => `${key}=${value}`)
}

export function buildStorageMounts(
    input: RuntimeExecutionInput
): SwarmServiceSpecInput['mounts'] {
    const binding = input.storageBinding
    if (!binding) {
        return []
    }

    // Object storage is delivered as environment/labels, not a mount. Refuse a
    // binding without the delivery/bucket metadata instead of silently mounting
    // a local volume for an s3 binding.
    if (binding.storageType === 's3') {
        requireObjectStoreBindingMetadata(binding)
        return []
    }
    /**
     * A swarm task can land on any node, so a host path (local/s3/nfs) cannot be
     * carried by the scheduler. Failing the deploy was unactionable: execution is
     * resolved server-side (DEPLOY-002), so the caller cannot "use the direct
     * docker runner". Mount the SAME service-keyed volume the volume binding
     * uses — the service keeps its data across redeploys and moves.
     */

    return [
        {
            type: 'volume',
            // Keyed by the SERVICE, not the deployment: a new deployment of the
            // same service must reattach the same volume, or the data written by
            // the previous deployment is orphaned on every redeploy (CLUSTER-043).
            source: `deployer-storage-${input.deployment.serviceId}`,
            target: binding.mountPath,
            readOnly: false,
        },
    ]
}

/**
 * The resource footprint the Swarm runner asks fleet admission for: the
 * scheduler reservation (or limit when no separate reservation is saved) per
 * task, multiplied by the desired replica count in the admission evaluator.
 */
export function swarmFleetAdmissionWorkload(
    deployment: RuntimeExecutionInput['deployment']
): FleetAdmissionWorkload {
    const cpuCores =
        deployment.cpuReservationShares ?? deployment.cpuShares ?? 0
    const memoryBytes =
        deployment.memoryReservationBytes ?? deployment.memoryLimitBytes ?? 0
    const replicas =
        typeof deployment.replicas === 'number' &&
        Number.isFinite(deployment.replicas) &&
        deployment.replicas >= 0
            ? Math.floor(deployment.replicas)
            : 1
    return {
        cpuMillicores: Math.round(Math.max(0, cpuCores) * 1000),
        memoryMb: Math.ceil(Math.max(0, memoryBytes) / 1_048_576),
        replicas,
        services: 1,
    }
}
