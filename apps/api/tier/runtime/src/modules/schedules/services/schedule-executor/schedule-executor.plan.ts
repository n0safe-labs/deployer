import { platformOverlayForPrefix } from '@deployer/docker'

import { resolveContainerImage } from '../../../runners/base/container-image.guard'
import {
    sanitizeEnvironmentVariables,
    sanitizeStartupCommand,
} from '../../../runners/docker/docker-runner.helpers'

import type { ResolvedDeploymentSettings } from '../../../deployment/services/deployment-request-resolution/deployment-request-resolution'

/**
 * A schedule → the exact one-shot containers it runs, in order.
 *
 * Pure, so the executor is a thin adapter and the spec proves the decisions without a
 * Docker daemon: no host ports unless the service publishes them, `restart: no` (a job
 * that exits is done), the workload's network and mounts, and its resolved environment.
 *
 * A single-command schedule stays valid: it becomes ONE implicit step. A multi-step
 * schedule carries ordered steps, each free to override the image, environment and
 * timeout; the executor runs them sequentially and stops on the first failure.
 *
 * Every refusal carries a sentence an operator can act on; the runner records it on the
 * run instead of starting a container that would have been wrong.
 */

export type ScheduleWorkload = {
    readonly deploymentId: string
    readonly containerName: string | null
    readonly containerImage: string | null
    readonly environment: string | null
}

export type ScheduleStepSpec = {
    readonly name: string
    /** Null falls back to the service's deployed image. */
    readonly image: string | null
    readonly command: string | null
    readonly env: Readonly<Record<string, string>>
    /** Null falls back to the schedule's timeout. */
    readonly timeoutSeconds: number | null
}

export type ScheduleJobSpec = {
    readonly scheduleId: string
    readonly serviceId: string
    readonly name: string
    /** Null when `steps` defines the work. */
    readonly command: string | null
    /** Empty means the single `command` is the whole schedule. */
    readonly steps: readonly ScheduleStepSpec[]
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly retries: number
    /** Base delay between attempts; the executor doubles it per attempt, capped. */
    readonly retryBackoffSeconds?: number
}

export type ScheduleMountPlan = {
    readonly type: 'volume' | 'bind' | 'tmpfs'
    readonly source: string
    readonly target: string
    readonly readOnly: boolean
}

export type SchedulePortPlan = {
    readonly containerPort: number
    readonly hostPort?: number
    readonly protocol: 'tcp' | 'udp'
}

export type ScheduleStepPlan = {
    readonly name: string
    readonly image: string
    readonly command: string | null
    readonly env: readonly string[]
    readonly timeoutMs: number
}

export type ScheduleContainerPlan = {
    /** Base name; the executor suffixes it with the step index and attempt. */
    readonly containerName: string
    readonly steps: readonly ScheduleStepPlan[]
    readonly labels: Readonly<Record<string, string>>
    readonly networkMode: string
    readonly ports: readonly SchedulePortPlan[]
    readonly mounts: readonly ScheduleMountPlan[]
    readonly ttlMs: number
    /** 1 + `retries`, applied to each step. */
    readonly attempts: number
    /** Base retry delay in seconds; 0 means retry immediately. */
    readonly retryBackoffSeconds: number
    /**
     * True when this engine is an active Swarm manager: each step then runs as a
     * one-shot Swarm service instead of a node-local container. The decision lives
     * here so the executor stays a thin adapter to whichever engine is present.
     */
    readonly swarm: boolean
    /**
     * False for a one-shot app job with no schedule-run ledger row: the executor
     * then skips attempt/log writes instead of targeting a missing run id.
     */
    readonly ledger?: boolean
}

export type SchedulePlanResult =
    | { readonly ok: true; readonly plan: ScheduleContainerPlan }
    | { readonly ok: false; readonly reason: string }

const CONTAINER_PREFIX = 'deployer-schedule'
const DEFAULT_TIMEOUT_SECONDS = 600
const DEFAULT_TTL_SECONDS = 3600
const IMPLICIT_STEP_NAME = 'run'

/**
 * A schedule runs a fresh one-shot per step. On an active Swarm it runs as a
 * one-shot Swarm service, so the step executes on a cluster node rather than on
 * whichever node happens to run the API; on a lone engine it stays a local
 * container. The plan records which, so the executor does not have to re-ask.
 */

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function positiveSeconds(value: number, fallback: number): number {
    return Number.isInteger(value) && value > 0 ? value : fallback
}

export function buildScheduleContainerPlan(input: {
    readonly schedule: ScheduleJobSpec
    readonly settings: ResolvedDeploymentSettings
    readonly workload: ScheduleWorkload | null
    /** The service's resolved RUNTIME environment (already split from build-only keys). */
    readonly environment: Readonly<Record<string, string>>
    readonly projectId: string | null
    readonly runId: string
    readonly platformPrefix: string | null
    /** True on an active Swarm manager: run each step as a one-shot Swarm service. */
    readonly swarmActive?: boolean
    /** False for app jobs that have no `service_schedule_runs` ledger row. */
    readonly ledger?: boolean
    readonly now?: Date
}): SchedulePlanResult {
    const { schedule } = input
    const singleCommand = schedule.steps.length === 0
    const stepSpecs: readonly ScheduleStepSpec[] = singleCommand
        ? [
              {
                  name: IMPLICIT_STEP_NAME,
                  image: null,
                  command: schedule.command ?? '',
                  env: {},
                  timeoutSeconds: null,
              },
          ]
        : schedule.steps

    const defaultTimeoutSeconds = positiveSeconds(
        schedule.timeoutSeconds,
        DEFAULT_TIMEOUT_SECONDS
    )

    const workload = input.workload
    const steps: ScheduleStepPlan[] = []
    for (const step of stepSpecs) {
        let command: string | null = null
        if (typeof step.command === 'string' && step.command.trim() !== '') {
            try {
                command = sanitizeStartupCommand(step.command)
            } catch (error) {
                return { ok: false, reason: reasonOf(error) }
            }
        }
        if (singleCommand && command === null) {
            return {
                ok: false,
                reason: `Schedule '${schedule.name}' has no command to run`,
            }
        }

        let image: string
        try {
            const override = step.image?.trim()
            image =
                override !== undefined && override.length > 0
                    ? override
                    : resolveContainerImage(
                          {
                              containerImage: workload?.containerImage ?? null,
                              containerName: workload?.containerName ?? null,
                              artifactDigest: null,
                              artifactSizeBytes: null,
                              buildLogsUrl: null,
                          },
                          {
                              deploymentId:
                                  workload?.deploymentId ?? input.runId,
                              serviceId: schedule.serviceId,
                              deploymentContainerName:
                                  workload?.containerName ?? null,
                              deploymentContainerImage:
                                  workload?.containerImage ?? null,
                              healthCheckUrl: null,
                          },
                          'docker'
                      )
        } catch (error) {
            return { ok: false, reason: reasonOf(error) }
        }

        const timeoutSeconds = positiveSeconds(
            step.timeoutSeconds ?? defaultTimeoutSeconds,
            defaultTimeoutSeconds
        )

        steps.push({
            name: step.name,
            image,
            command,
            env: sanitizeEnvironmentVariables({
                ...input.environment,
                ...step.env,
            }),
            timeoutMs: timeoutSeconds * 1000,
        })
    }

    const runtimeOptions = input.settings.runtimeRunnerOptions
    const ports = (runtimeOptions?.portMappings ?? []).map((mapping) => ({
        containerPort: mapping.containerPort,
        ...(mapping.hostPort === undefined
            ? {}
            : { hostPort: mapping.hostPort }),
        protocol: mapping.protocol,
    }))
    const mounts = (runtimeOptions?.mounts ?? []).map((mount) => ({
        type: mount.type,
        source: mount.source,
        target: mount.target,
        readOnly: mount.readOnly === true,
    }))

    const suffix = input.runId.replace(/-/g, '').slice(0, 12)
    const ttlSeconds = positiveSeconds(schedule.ttlSeconds, DEFAULT_TTL_SECONDS)

    return {
        ok: true,
        plan: {
            containerName: `${CONTAINER_PREFIX}-${schedule.serviceId.slice(0, 8)}-${suffix}`,
            steps,
            labels: {
                'deployer.managed': 'true',
                'deployer.managed_by': 'service_schedule',
                'deployer.managed_reason': 'schedule_execution',
                'deployer.service_id': schedule.serviceId,
                'deployer.schedule_id': schedule.scheduleId,
                'deployer.schedule_run_id': input.runId,
                ...(input.projectId
                    ? { 'deployer.project_id': input.projectId }
                    : {}),
                ...(workload?.environment
                    ? { 'deployer.environment': workload.environment }
                    : {}),
            },
            // DEPLOY-056: a job that must reach the service's database joins the same
            // overlay the workload runs on.
            networkMode:
                runtimeOptions?.networkMode ??
                platformOverlayForPrefix(input.platformPrefix ?? undefined),
            ports,
            mounts,
            ttlMs: ttlSeconds * 1000,
            attempts: 1 + Math.max(0, Math.trunc(schedule.retries)),
            retryBackoffSeconds: Math.min(
                3600,
                Math.max(0, Math.trunc(schedule.retryBackoffSeconds ?? 0))
            ),
            swarm: input.swarmActive === true,
            ledger: input.ledger !== false,
        },
    }
}
