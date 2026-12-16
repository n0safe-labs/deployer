/**
 * Pure Nomad job builder.
 *
 * One service job: a single task from the prepared image, a bridge network with a
 * dynamic `http` port, a Nomad-native service stanza (no Consul needed), checks,
 * restart policy and the platform's labels as job/group meta and service tags.
 */
import {
    buildWorkloadHardening,
    nomadHardeningFields,
    type WorkloadHardeningSpec,
} from '../../base/workload-hardening'

export type NomadResourceRequirements = {
    readonly cpuShares?: number | undefined
    readonly memoryLimitBytes?: number | undefined
    readonly cpuReservationShares?: number | undefined
    readonly memoryReservationBytes?: number | undefined
}

export type NomadHealthCheck = {
    readonly path: string
    readonly port: number
    readonly scheme: 'http' | 'https'
    readonly intervalSeconds: number
    readonly timeoutSeconds: number
    readonly retries: number
    readonly startPeriodSeconds: number
    /** Shell command used instead of the native HTTP check (command/status/body probes). */
    readonly command?: string | null | undefined
}

export type NomadJobInput = {
    /** Stable job id; `jobName` from the saved config or a derived name. */
    readonly jobName: string
    readonly namespace?: string | null | undefined
    readonly datacenters: readonly string[]
    readonly image: string
    readonly replicas: number
    /** Container port published as the dynamic `http` host port. */
    readonly port: number
    readonly labels: Readonly<Record<string, string>>
    readonly env?: Readonly<Record<string, string>> | undefined
    /** Docker entrypoint + args; a startup shell command becomes `/bin/sh -c <cmd>`. */
    readonly command?: readonly string[] | null | undefined
    readonly healthCheck?: NomadHealthCheck | null | undefined
    readonly resources?: NomadResourceRequirements | undefined
    readonly restartPolicy?: 'none' | 'on-failure' | 'any' | undefined
    readonly restartMaxAttempts?: number | null | undefined
    readonly restartDelaySeconds?: number | null | undefined
    readonly stopGraceSeconds?: number | null | undefined
    readonly updateParallelism?: number | null | undefined
    readonly updateFailureAction?: 'rollback' | 'pause' | 'continue' | undefined
    readonly progressDeadlineSeconds?: number | undefined
    /** Shared workload hardening; defaults to the hardened non-root spec. */
    readonly hardening?: WorkloadHardeningSpec | undefined
    /** Nomad host volume carrying the node-local runtime socket door. */
    readonly runtimeVolume?:
        | {
              readonly name: string
              readonly mountPath?: string | undefined
          }
        | null
        | undefined
    /** Trusted per-deployment token directory bind-mounted read-only via the Docker driver. */
    readonly runtimeTokenMount?:
        | {
              readonly source: string
              readonly target: string
          }
        | null
        | undefined
}

export type NomadJobSpec = {
    readonly job: Record<string, unknown>
    readonly jobId: string
    readonly serviceName: string
    readonly taskGroup: string
}

export const NOMAD_TASK_NAME = 'app'
export const NOMAD_TASK_GROUP = 'app'

/** A Nomad job id safe for the API path and Nomad's name grammar. */
export function nomadJobName(value: string, fallback = 'app'): string {
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 128)
        .replace(/-+$/g, '')
    return normalized === '' ? fallback : normalized
}

const NANOS_PER_SECOND = 1_000_000_000
const MEBIBYTE = 1_048_576

function secondsToNanos(seconds: number | null | undefined): number {
    if (seconds === null || seconds === undefined) return 0
    return Math.max(0, Math.round(seconds * NANOS_PER_SECOND))
}

function restartPolicy(input: NomadJobInput): Record<string, unknown> {
    const delay = secondsToNanos(input.restartDelaySeconds ?? 15)
    if (input.restartPolicy === 'any') {
        // Nomad: attempts 0 means "restart indefinitely".
        return {
            Attempts: 0,
            Interval: secondsToNanos(1_800),
            Delay: delay,
            Mode: 'delay',
        }
    }
    if (input.restartPolicy === 'none') {
        // Nomad has no hard "never restart"; one bounded restart is the closest
        // expression of "do not keep flipping a broken task".
        return {
            Attempts: 1,
            Interval: secondsToNanos(1_800),
            Delay: delay,
            Mode: 'fail',
        }
    }
    return {
        Attempts: Math.max(1, Math.trunc(input.restartMaxAttempts ?? 2)),
        Interval: secondsToNanos(1_800),
        Delay: delay,
        Mode: 'fail',
    }
}

function resourcesOf(
    resources: NomadResourceRequirements | undefined
): Record<string, unknown> {
    const cpu = resources?.cpuReservationShares ?? resources?.cpuShares
    const memory =
        resources?.memoryReservationBytes ?? resources?.memoryLimitBytes
    return {
        ...(cpu === undefined || cpu <= 0
            ? {}
            : { CPU: Math.max(20, Math.round(cpu * 1_000)) }),
        ...(memory === undefined || memory <= 0
            ? {}
            : { MemoryMB: Math.max(1, Math.round(memory / MEBIBYTE)) }),
    }
}

function checksOf(
    healthCheck: NomadHealthCheck | null | undefined
): Record<string, unknown>[] {
    if (healthCheck === null || healthCheck === undefined) return []
    const command = healthCheck.command?.trim() ?? ''
    return [
        {
            Name: 'health',
            ...(command === ''
                ? {
                      Type: 'http',
                      Path: healthCheck.path.startsWith('/')
                          ? healthCheck.path
                          : `/${healthCheck.path}`,
                      Protocol: healthCheck.scheme,
                  }
                : {
                      Type: 'script',
                      Command: '/bin/sh',
                      Args: ['-c', command],
                  }),
            PortLabel: 'http',
            Interval: secondsToNanos(healthCheck.intervalSeconds),
            Timeout: secondsToNanos(healthCheck.timeoutSeconds),
            CheckRestart: {
                Limit: Math.max(1, Math.trunc(healthCheck.retries)),
                Grace: secondsToNanos(healthCheck.startPeriodSeconds),
            },
        },
    ]
}

/** Job/group meta keys and service tags from the managed labels. */
function labelsOf(labels: Readonly<Record<string, string>>): {
    meta: Record<string, string>
    tags: string[]
} {
    return {
        meta: { ...labels },
        tags: Object.entries(labels).map(([key, value]) => `${key}=${value}`),
    }
}

export function buildNomadJob(input: NomadJobInput): NomadJobSpec {
    const { meta, tags } = labelsOf(input.labels)
    const checks = checksOf(input.healthCheck)
    const taskCommand = input.command ?? []
    const hardening =
        input.hardening ?? buildWorkloadHardening({ tmpfs: false })
    const hardeningFields = nomadHardeningFields(hardening)
    const runtimeVolume = input.runtimeVolume ?? null
    const runtimeTokenMount = input.runtimeTokenMount ?? null
    const effectiveResources: NomadResourceRequirements = {
        cpuShares: input.resources?.cpuShares ?? hardening.nanoCpus / 1e9,
        memoryLimitBytes:
            input.resources?.memoryLimitBytes ?? hardening.memoryLimitBytes,
        cpuReservationShares: input.resources?.cpuReservationShares,
        memoryReservationBytes: input.resources?.memoryReservationBytes,
    }
    const progressDeadlineSeconds = Math.max(
        1,
        Math.trunc(input.progressDeadlineSeconds ?? 900)
    )
    const job = {
        ID: input.jobName,
        Name: input.jobName,
        ...(input.namespace === undefined ||
        input.namespace === null ||
        input.namespace === ''
            ? {}
            : { Namespace: input.namespace }),
        Datacenters: [...input.datacenters],
        Type: 'service',
        Priority: 50,
        Meta: meta,
        Update: {
            MaxParallel: Math.max(1, Math.trunc(input.updateParallelism ?? 1)),
            HealthCheck: checks.length > 0 ? 'checks' : 'task_states',
            MinHealthyTime: secondsToNanos(10),
            HealthyDeadline: secondsToNanos(progressDeadlineSeconds),
            ProgressDeadline: secondsToNanos(progressDeadlineSeconds),
            AutoRevert: !(
                input.updateFailureAction === 'continue' ||
                input.updateFailureAction === 'pause'
            ),
            AutoPromote: false,
            Canary: 0,
        },
        TaskGroups: [
            {
                Name: NOMAD_TASK_GROUP,
                Count: Math.max(0, Math.trunc(input.replicas)),
                Meta: meta,
                RestartPolicy: restartPolicy(input),
                Networks: [
                    {
                        Mode: 'bridge',
                        DynamicPorts: [{ Label: 'http', To: input.port }],
                    },
                ],
                ...(runtimeVolume === null
                    ? {}
                    : {
                          Volumes: {
                              [runtimeVolume.name]: {
                                  Name: runtimeVolume.name,
                                  Type: 'host',
                                  ReadOnly: false,
                              },
                          },
                      }),
                Services: [
                    {
                        Name: input.jobName,
                        Provider: 'nomad',
                        PortLabel: 'http',
                        Tags: tags,
                        Meta: meta,
                        ...(checks.length === 0 ? {} : { Checks: checks }),
                    },
                ],
                Tasks: [
                    {
                        Name: NOMAD_TASK_NAME,
                        Driver: 'docker',
                        Config: {
                            ...hardeningFields.dockerConfig,
                            image: input.image,
                            // A reused tag may point at an older local image on the
                            // node; deploys must start the image they built.
                            force_pull: true,
                            ports: ['http'],
                            ...(taskCommand.length === 0
                                ? {}
                                : {
                                      command: taskCommand[0],
                                      args: taskCommand.slice(1),
                                  }),
                            ...(runtimeTokenMount === null
                                ? {}
                                : {
                                      mount: [
                                          {
                                              type: 'bind',
                                              source: runtimeTokenMount.source,
                                              target: runtimeTokenMount.target,
                                              readonly: true,
                                          },
                                      ],
                                  }),
                        },
                        LogConfig: hardeningFields.logConfig,
                        ...(input.env === undefined ||
                        Object.keys(input.env).length === 0
                            ? {}
                            : { Env: { ...input.env } }),
                        Resources: resourcesOf(effectiveResources),
                        ...(runtimeVolume === null
                            ? {}
                            : {
                                  VolumeMounts: [
                                      {
                                          Volume: runtimeVolume.name,
                                          Destination:
                                              runtimeVolume.mountPath ??
                                              '/run/deployer-runtime',
                                          ReadOnly: false,
                                      },
                                  ],
                              }),
                        ...(input.stopGraceSeconds === undefined ||
                        input.stopGraceSeconds === null
                            ? {}
                            : {
                                  KillTimeout: secondsToNanos(
                                      input.stopGraceSeconds
                                  ),
                              }),
                    },
                ],
            },
        ],
    }

    return {
        job,
        jobId: input.jobName,
        serviceName: input.jobName,
        taskGroup: NOMAD_TASK_GROUP,
    }
}

/**
 * The URL the service is reachable at: the operator's `NOMAD_ROUTE_BASE_URL`
 * when set, else `<node address>:<dynamic host port>` from the running allocation.
 */
export function nomadRouteUrl(input: {
    readonly routeBaseUrl?: string | null | undefined
    readonly host: string
    readonly port: number
}): string {
    const base = input.routeBaseUrl?.trim() ?? ''
    if (base !== '') return base
    return `http://${input.host}:${String(input.port)}`
}
