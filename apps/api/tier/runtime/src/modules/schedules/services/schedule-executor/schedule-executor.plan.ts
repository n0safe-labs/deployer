import { platformOverlayForPrefix } from '@deployer/docker'

import type { SchedulePlacement } from '@deployer/schema/global/runtime/schedule'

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
    /** Where the one-shot runs; Docker/Swarm when absent. */
    readonly placement?: SchedulePlacement | null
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
    readonly provider?: 'docker'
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
}

/** One one-shot batch/v1 Job per schedule step. */
export type ScheduleKubernetesJobPlan = {
    readonly provider: 'kubernetes'
    readonly scheduleId: string
    readonly serviceId: string
    readonly runId: string
    readonly clusterId: string
    readonly namespace: string
    readonly jobs: readonly {
        readonly name: string
        readonly namespace: string
        readonly spec: Record<string, unknown>
    }[]
    readonly labels: Readonly<Record<string, string>>
    readonly timeoutMs: number
    readonly ttlMs: number
}

/** One one-shot Nomad batch job per schedule step. */
export type ScheduleNomadJobPlan = {
    readonly provider: 'nomad'
    readonly scheduleId: string
    readonly serviceId: string
    readonly runId: string
    readonly clusterId: string | null
    readonly namespace: string | null
    readonly datacenter: string
    readonly jobs: readonly {
        readonly name: string
        readonly namespace: string | null
        readonly datacenter: string
        readonly spec: Record<string, unknown>
    }[]
    readonly labels: Readonly<Record<string, string>>
    readonly timeoutMs: number
    readonly ttlMs: number
}

export type ScheduleExecutionPlan =
    ScheduleContainerPlan | ScheduleKubernetesJobPlan | ScheduleNomadJobPlan

export type SchedulePlanResult =
    | { readonly ok: true; readonly plan: ScheduleExecutionPlan }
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

function sanitizeDnsJobName(value: string): string {
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '')
    return normalized === '' ? 'deployer-schedule' : normalized
}

function sanitizeNomadJobName(value: string): string {
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 128)
        .replace(/-+$/g, '')
    return normalized === '' ? 'deployer-schedule' : normalized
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
    const baseName = `${CONTAINER_PREFIX}-${schedule.serviceId.slice(0, 8)}-${suffix}`
    const labels: Record<string, string> = {
        'deployer.managed': 'true',
        'deployer.managed_by': 'service_schedule',
        'deployer.managed_reason': 'schedule_execution',
        'deployer.service_id': schedule.serviceId,
        'deployer.schedule_id': schedule.scheduleId,
        'deployer.schedule_run_id': input.runId,
        ...(input.projectId ? { 'deployer.project_id': input.projectId } : {}),
        ...(workload?.environment
            ? { 'deployer.environment': workload.environment }
            : {}),
    }

    const placement: SchedulePlacement = schedule.placement ?? {
        provider: 'docker',
    }

    if (placement.provider === 'kubernetes') {
        const clusterId = placement.clusterId?.trim() ?? ''
        if (clusterId === '') {
            return {
                ok: false,
                reason: 'kubernetes placement requires clusterId before this schedule can run',
            }
        }
        const namespace = placement.namespace?.trim() ?? ''
        if (namespace === '') {
            return {
                ok: false,
                reason: 'kubernetes placement requires namespace before this schedule can run',
            }
        }
        const jobBase = sanitizeDnsJobName(placement.jobName ?? baseName)
        const jobs = steps.map((step, index) => {
            const name = sanitizeDnsJobName(
                steps.length === 1
                    ? jobBase
                    : `${jobBase}-s${String(index + 1)}`
            )
            return {
                name,
                namespace,
                spec: {
                    apiVersion: 'batch/v1',
                    kind: 'Job',
                    metadata: {
                        name,
                        namespace,
                        labels: {
                            ...labels,
                            'deployer.schedule_step': step.name,
                        },
                    },
                    spec: {
                        backoffLimit:
                            1 + Math.max(0, Math.trunc(schedule.retries)),
                        activeDeadlineSeconds: Math.max(
                            1,
                            Math.ceil(step.timeoutMs / 1000)
                        ),
                        ttlSecondsAfterFinished: Math.max(
                            1,
                            Math.min(86_400, ttlSeconds)
                        ),
                        template: {
                            metadata: {
                                labels: {
                                    ...labels,
                                    'deployer.schedule_step': step.name,
                                },
                            },
                            spec: {
                                restartPolicy: 'Never',
                                containers: [
                                    {
                                        name: 'step',
                                        image: step.image,
                                        ...(step.command === null
                                            ? {}
                                            : {
                                                  command: [
                                                      '/bin/sh',
                                                      '-lc',
                                                      step.command,
                                                  ],
                                              }),
                                        env: step.env.map((entry) => {
                                            const at = entry.indexOf('=')
                                            return at === -1
                                                ? { name: entry, value: '' }
                                                : {
                                                      name: entry.slice(0, at),
                                                      value: entry.slice(
                                                          at + 1
                                                      ),
                                                  }
                                        }),
                                    },
                                ],
                            },
                        },
                    },
                },
            }
        })
        return {
            ok: true,
            plan: {
                provider: 'kubernetes',
                scheduleId: schedule.scheduleId,
                serviceId: schedule.serviceId,
                runId: input.runId,
                clusterId,
                namespace,
                jobs,
                labels,
                timeoutMs: defaultTimeoutSeconds * 1000,
                ttlMs: ttlSeconds * 1000,
            },
        }
    }

    if (placement.provider === 'nomad') {
        const datacenter = placement.datacenter?.trim() ?? ''
        if (datacenter === '') {
            return {
                ok: false,
                reason: 'nomad placement requires datacenter before this schedule can run',
            }
        }
        const namespace = placement.namespace?.trim() || null
        const jobBase = sanitizeNomadJobName(placement.jobName ?? baseName)
        const jobs = steps.map((step, index) => {
            const name = sanitizeNomadJobName(
                steps.length === 1
                    ? jobBase
                    : `${jobBase}-s${String(index + 1)}`
            )
            const env = Object.fromEntries(
                step.env.map((entry) => {
                    const at = entry.indexOf('=')
                    return at === -1
                        ? [entry, '']
                        : [entry.slice(0, at), entry.slice(at + 1)]
                })
            )
            return {
                name,
                namespace,
                datacenter,
                spec: {
                    ID: name,
                    Name: name,
                    ...(namespace === null ? {} : { Namespace: namespace }),
                    Datacenters: [datacenter],
                    Type: 'batch',
                    Priority: 50,
                    Meta: {
                        ...labels,
                        'deployer.schedule_step': step.name,
                    },
                    TaskGroups: [
                        {
                            Name: 'schedule',
                            Count: 1,
                            RestartPolicy: {
                                Attempts: 1,
                                Interval: 1_800_000_000_000,
                                Delay: Math.max(
                                    0,
                                    Math.round(
                                        Math.min(
                                            300,
                                            Math.max(
                                                0,
                                                Math.trunc(
                                                    schedule.retryBackoffSeconds ??
                                                        0
                                                )
                                            )
                                        ) * 1_000_000_000
                                    )
                                ),
                                Mode: 'fail',
                            },
                            Tasks: [
                                {
                                    Name: 'step',
                                    Driver: 'docker',
                                    Config: {
                                        image: step.image,
                                        force_pull: false,
                                        ...(step.command === null
                                            ? {}
                                            : {
                                                  command: '/bin/sh',
                                                  args: ['-lc', step.command],
                                              }),
                                    },
                                    Env: env,
                                },
                            ],
                        },
                    ],
                },
            }
        })
        return {
            ok: true,
            plan: {
                provider: 'nomad',
                scheduleId: schedule.scheduleId,
                serviceId: schedule.serviceId,
                runId: input.runId,
                clusterId: placement.clusterId ?? null,
                namespace,
                datacenter,
                jobs,
                labels,
                timeoutMs: defaultTimeoutSeconds * 1000,
                ttlMs: ttlSeconds * 1000,
            },
        }
    }

    return {
        ok: true,
        plan: {
            provider: 'docker',
            containerName: baseName,
            steps,
            labels,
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
        },
    }
}
