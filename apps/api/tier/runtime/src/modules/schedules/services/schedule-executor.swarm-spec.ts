
import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    toDockerServiceSpec,
    type SwarmServicesShape,
} from '@deployer/docker'

import type {
    ScheduleContainerPlan,
    ScheduleStepPlan,
} from './schedule-executor.plan'

/** Exactly what the engine's `create` accepts: no dockerode import leaks here. */
export type ScheduleSwarmServiceSpec = Parameters<
    SwarmServicesShape['create']
>[0]

/**
 * One step → one one-shot Swarm service.
 *
 * Pure, so the spec proves the service shape without a daemon: `restart: none`
 * (a job that exits is done), exactly one replica, no published ports (nobody
 * connects to a job), the plan's network and mounts, and the step's command and
 * environment.
 *
 * The service is transient: the executor removes it as soon as its task settles.
 */

/** How often the executor asks the engine whether the task settled. */
export const SWARM_SCHEDULE_POLL_INTERVAL_MS = 500

/** Service names are DNS labels: lowercase, alphanumeric, `-`, ≤63 chars. */
export function scheduleSwarmServiceName(
    plan: ScheduleContainerPlan,
    stepIndex: number,
    attempt: number
): string {
    return `${plan.containerName}-s${String(stepIndex + 1)}-${String(attempt)}`
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 63)
}

/**
 * A task cannot join the node-local `bridge` (or `host`/`none`) network; only a
 * joinable overlay is expressible. The local runner uses these modes, so a plan
 * can carry them here; silently dropping them would be wrong too, but attaching
 * them fails the service outright. The plan's default is the platform overlay.
 */
function joinableNetwork(mode: string): boolean {
    return mode !== 'host' && mode !== 'none' && mode !== 'bridge'
}

export function buildScheduleSwarmServiceSpec(
    plan: ScheduleContainerPlan,
    step: ScheduleStepPlan,
    stepIndex: number,
    attempt: number
): ScheduleSwarmServiceSpec {
    const name = scheduleSwarmServiceName(plan, stepIndex, attempt)

    /*
     * The deployment runner reaps any service carrying the SAME
     * `deployer.service_id` + `deployer.environment` under a different name.
     * A schedule running while a deploy happens must not be mistaken for a
     * superseded deployment, so the environment label stays on the CONTAINER
     * (where an operator still sees it) and off the service.
     */
    const serviceLabels: Record<string, string> = { ...plan.labels }
    delete serviceLabels['deployer.environment']

    const spec: SwarmServiceSpecInput = {
        name,
        image: step.image,
        mode: 'replicated',
        replicas: 1,
        env: [...step.env],
        // `Command` would replace the image's entrypoint. The command a schedule
        // declares is the shell line a container runs, which is `Args` — exact
        // parity with the local path's `Cmd`.
        command: [],
        args:
            step.command === null
                ? []
                : ['/bin/sh', '-lc', step.command],
        labels: serviceLabels,
        containerLabels: {
            ...plan.labels,
            'deployer.schedule_step': step.name,
            'deployer.image_ref': step.image,
        },
        mounts: plan.mounts.map((mount) => ({
            type: mount.type,
            source: mount.source,
            target: mount.target,
            readOnly: mount.readOnly,
        })),
        placementPreferences: [],
        placementConstraints: [],
        resourcesLimits: {},
        resourcesReservations: {},
        restartPolicy: { condition: 'none', maxAttempts: 0 },
        networks: joinableNetwork(plan.networkMode)
            ? [{ target: plan.networkMode, aliases: [] }]
            : [],
        healthcheck: null,
        // A create-only service never rolls, but the engine still validates the
        // block: stop-first/pause is the least surprising shape for a job.
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'pause',
        },
        // No published ports: nothing connects to a job, and a job holds no port.
        endpointPorts: [],
        endpointMode: 'dnsrr',
        stopGracePeriodSeconds: 10,
    }

    return toDockerServiceSpec(spec)
}
