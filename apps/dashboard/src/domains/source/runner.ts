/**
 * How a component is executed once it is an image: the RUNNER.
 *
 * A component now declares three things, in the order a release goes through them:
 *
 *   PROVIDER  where the code or image comes from           (source/model.ts)
 *   BUILDER   what turns code into an image                 (source/model.ts, only for code)
 *   RUNNER    how that image is executed: as a long-running service, a function, a schedule,
 *             a one-off job, a daemon on every node, or a static file server; with its command,
 *             health probe, volumes, resources, how it is stopped and what it may do
 *
 * The primitive says WHAT the component is (a database, a worker); the runner says HOW it runs. They
 * usually agree, which is why a primitive picks the runner's defaults, but they are separate on
 * purpose: a worker can run as a daemon on every node, a "web app" can be a function, and a job
 * and a cron share an image yet run differently.
 */

export type RunnerKind =
    'service' | 'function' | 'schedule' | 'job' | 'daemon' | 'static'

export const RUNNER_KINDS: readonly {
    value: RunnerKind
    label: string
    hint: string
}[] = [
    {
        value: 'service',
        label: 'Long-running service',
        hint: 'Starts and stays up, with a set number of copies. Restarted if it exits.',
    },
    {
        value: 'function',
        label: 'Function',
        hint: 'Started by a request, stopped when idle. Scales to zero and to many copies.',
    },
    {
        value: 'schedule',
        label: 'Scheduled run',
        hint: 'Started on a schedule, runs to completion, then stops.',
    },
    {
        value: 'job',
        label: 'One-off job',
        hint: 'Started by a release or by you, runs to completion, then stops.',
    },
    {
        value: 'daemon',
        label: 'One per node',
        hint: 'Exactly one copy on every node that matches: an agent, a log shipper.',
    },
    {
        value: 'static',
        label: 'Static file server',
        hint: 'Serves a folder of files. No command of your own.',
    },
]

/**
 * Which engine of the platform orchestrates the copies. `auto` lets the platform choose (Swarm when
 * the project spans nodes, a single Docker host otherwise). The backend's own runners are these
 * engines combined with a way of building; here the engine is only the "where" of running.
 */
export type RunnerEngine = 'auto' | 'docker' | 'swarm'

export const RUNNER_ENGINES: readonly {
    value: RunnerEngine
    label: string
    hint: string
}[] = [
    {
        value: 'auto',
        label: 'Let the platform choose',
        hint: 'Swarm when the project spans several nodes, one Docker host otherwise.',
    },
    {
        value: 'docker',
        label: 'One Docker host',
        hint: 'Plain containers on a single node. Simplest; no spreading across nodes.',
    },
    {
        value: 'swarm',
        label: 'Swarm',
        hint: 'Copies spread across nodes with rolling updates and a routing mesh.',
    },
]

export type RestartPolicy = 'on-failure' | 'always' | 'never'
export type StopSignal = 'SIGTERM' | 'SIGINT' | 'SIGQUIT'

export interface HealthProbe {
    type: 'none' | 'http' | 'tcp' | 'exec'
    /** For `http` and `tcp`: the port to probe. Null uses the component's first port. */
    port: number | null
    /** For `http`. */
    scheme: 'http' | 'https'
    method: 'GET' | 'HEAD'
    /** For `http`. */
    path: string
    /** For `exec`: exits 0 when healthy. */
    command: string
    intervalSeconds: number
    timeoutSeconds: number
    /** Consecutive failures before a copy is replaced. */
    failureThreshold: number
    /** Consecutive successes before a copy is considered ready. */
    successThreshold: number
    /** Time a copy gets to start before failures count. */
    startPeriodSeconds: number
}

export interface RunnerVolume {
    mountPath: string
    sizeGiB: number
    /** Kept when the component is replaced; otherwise scratch space that goes with the copy. */
    persistent: boolean
}

export interface RunnerDecl {
    kind: RunnerKind
    engine: RunnerEngine
    /** Replaces the image's own command. Empty keeps it. */
    command: string
    /** Replaces the image's entrypoint. Empty keeps it. */
    entrypoint: string
    workingDir: string
    /** The user the process runs as. Empty keeps the image's. */
    user: string
    restart: RestartPolicy
    stopSignal: StopSignal
    /** Time a copy gets to finish its work after the stop signal, before it is killed. */
    graceSeconds: number
    health: HealthProbe
    volumes: RunnerVolume[]
    /** Limits, as typed: `0.5`, `512m`. Empty is the platform default. */
    cpu: string
    memory: string
    readOnlyRoot: boolean
    nonRoot: boolean

    // ── advanced runtime ────────────────────────────────────────────────────
    // Optional on the type so a topology written before these existed still
    // reads; the editor treats a missing value as the Docker default.
    /** For a scheduled run: a five-field cron expression. */
    schedule?: string
    timezone?: string
    /** If the previous scheduled run is still going. */
    scheduleOverlap?: 'skip' | 'allow' | 'replace'
    /** Restart the copy at most this many times; 0 means the platform's default. */
    restartAttempts?: number
    /** Seconds between restarts. 0 means the platform's default. */
    restartBackoffSeconds?: number
    /** A one-off job: attempts before it is marked failed. */
    jobRetries?: number
    /** A one-off job: stop it after this many seconds. 0 means no limit. */
    jobTimeoutSeconds?: number
    /** A one-off job: delete a finished copy after this many seconds. */
    jobTtlSeconds?: number
    /** A function: requests handled at once per copy. */
    functionConcurrency?: number
    functionMaxInstances?: number
    functionIdleSeconds?: number
    functionTimeoutSeconds?: number
    /** A daemon: nodes that must all carry this label. Empty means every node. */
    daemonNodeSelector?: { key: string; value: string }[]
    /** Extra metadata on the container, useful to policies and to people. */
    labels?: Record<string, string>
    networkMode?: 'default' | 'bridge' | 'host' | 'none' | 'overlay'
    /** Run a tiny init process as PID 1, so zombies are reaped. */
    init?: boolean
    tty?: boolean
    stdinOpen?: boolean
    dns?: string[]
    /** `host:ip` entries added to /etc/hosts inside the container. */
    extraHosts?: string[]
    capAdd?: string[]
    capDrop?: string[]
    securityOpts?: string[]
    sysctls?: { key: string; value: string }[]
    /** `name`, soft and hard limits. */
    ulimits?: { name: string; soft: number; hard: number }[]
    /** Writable in-memory mounts, such as `/tmp`. */
    tmpfs?: string[]
    pidMode?: 'private' | 'host'
    /** Host devices passed through, such as `/dev/fuse`. */
    devices?: { path: string; permissions: string }[]
}

export function defaultHealth(path = ''): HealthProbe {
    return {
        type: path === '' ? 'none' : 'http',
        port: null,
        scheme: 'http',
        method: 'GET',
        path,
        command: '',
        intervalSeconds: 10,
        timeoutSeconds: 3,
        failureThreshold: 3,
        successThreshold: 1,
        startPeriodSeconds: 15,
    }
}

/**
 * Starting values for a runner. `processType` is the primitive's (`web`, `worker`, `cron`, `release`,
 * `sidecar`); the rest narrow it. Nothing here is a limit: every field is editable.
 */
export function defaultRunner(options: {
    processType: string
    stateful: boolean
    scalesToZero: boolean
    staticSite: boolean
    healthPath: string
}): RunnerDecl {
    const kind: RunnerKind = options.staticSite
        ? 'static'
        : options.scalesToZero
          ? 'function'
          : options.processType === 'cron'
            ? 'schedule'
            : options.processType === 'release'
              ? 'job'
              : 'service'
    const runsToCompletion = kind === 'schedule' || kind === 'job'
    return {
        kind,
        engine: 'auto',
        command: '',
        entrypoint: '',
        workingDir: '',
        user: '',
        restart: runsToCompletion ? 'never' : 'on-failure',
        stopSignal: 'SIGTERM',
        graceSeconds: options.stateful ? 60 : 30,
        health: runsToCompletion
            ? defaultHealth()
            : defaultHealth(options.healthPath),
        volumes: [],
        cpu: '',
        memory: '',
        readOnlyRoot: false,
        nonRoot: false,
        schedule: kind === 'schedule' ? '0 3 * * *' : '',
        timezone: 'UTC',
        scheduleOverlap: 'skip',
        restartAttempts: 0,
        restartBackoffSeconds: 0,
        jobRetries: 0,
        jobTimeoutSeconds: 0,
        jobTtlSeconds: 0,
        functionConcurrency: 10,
        functionMaxInstances: 20,
        functionIdleSeconds: 300,
        functionTimeoutSeconds: 60,
        daemonNodeSelector: [],
        labels: {},
        networkMode: 'default',
        init: false,
        tty: false,
        stdinOpen: false,
        dns: [],
        extraHosts: [],
        capAdd: [],
        capDrop: [],
        securityOpts: [],
        sysctls: [],
        ulimits: [],
        tmpfs: [],
        pidMode: 'private',
        devices: [],
    }
}

/** A runner written by an older form still reads: every missing field falls back to the default. */
export function normalizeRunner(
    runner: Partial<RunnerDecl> | null | undefined,
    fallback?: RunnerDecl
): RunnerDecl {
    const base =
        fallback ??
        defaultRunner({
            processType: 'web',
            stateful: false,
            scalesToZero: false,
            staticSite: false,
            healthPath: '',
        })
    const merged = { ...base, ...(runner ?? {}) }
    return {
        ...merged,
        health: { ...base.health, ...merged.health },
        volumes: merged.volumes,
        labels: merged.labels ?? {},
        dns: merged.dns ?? [],
        extraHosts: merged.extraHosts ?? [],
        capAdd: merged.capAdd ?? [],
        capDrop: merged.capDrop ?? [],
        securityOpts: merged.securityOpts ?? [],
        sysctls: merged.sysctls ?? [],
        ulimits: merged.ulimits ?? [],
        tmpfs: merged.tmpfs ?? [],
        devices: merged.devices ?? [],
        daemonNodeSelector: merged.daemonNodeSelector ?? [],
    }
}

/** Which parts of the runner mean something for this kind, so the form shows only those. */
export function runnerSupports(kind: RunnerKind): {
    command: boolean
    health: boolean
    restart: boolean
    volumes: boolean
    stop: boolean
} {
    switch (kind) {
        case 'static':
            return {
                command: false,
                health: true,
                restart: true,
                volumes: false,
                stop: false,
            }
        case 'function':
            return {
                command: true,
                health: true,
                restart: false,
                volumes: false,
                stop: true,
            }
        case 'schedule':
        case 'job':
            return {
                command: true,
                health: false,
                restart: false,
                volumes: true,
                stop: true,
            }
        default:
            return {
                command: true,
                health: true,
                restart: true,
                volumes: true,
                stop: true,
            }
    }
}

export function runnerProblems(
    runner: RunnerDecl,
    who = 'The runner'
): string[] {
    const problems: string[] = []
    const support = runnerSupports(runner.kind)
    if (
        (runner.kind === 'schedule' || runner.kind === 'job') &&
        runner.command.trim() === '' &&
        runner.entrypoint.trim() === ''
    )
        problems.push(`${who} needs the command it runs.`)
    if (runner.cpu.trim() !== '' && !/^\d+(\.\d+)?$/.test(runner.cpu.trim()))
        problems.push(`${who}: CPU is a number of cores like 0.5 or 2.`)
    if (
        runner.memory.trim() !== '' &&
        !/^\d+(\.\d+)?\s*[kmgKMG]?$/.test(runner.memory.trim())
    )
        problems.push(`${who}: memory is an amount like 512m or 1g.`)
    if (
        !Number.isInteger(runner.graceSeconds) ||
        runner.graceSeconds < 0 ||
        runner.graceSeconds > 3600
    )
        problems.push(
            `${who}: the time to stop is a whole number of seconds from 0 to 3600.`
        )
    if (
        support.health &&
        runner.health.type === 'http' &&
        !runner.health.path.startsWith('/')
    )
        problems.push(`${who}: the health check path starts with /.`)
    if (
        support.health &&
        runner.health.type === 'exec' &&
        runner.health.command.trim() === ''
    )
        problems.push(`${who} needs the command that checks its health.`)
    if (support.health && runner.health.type !== 'none') {
        const {
            intervalSeconds,
            timeoutSeconds,
            failureThreshold,
            successThreshold,
            startPeriodSeconds,
            port,
        } = runner.health
        if (
            ![
                intervalSeconds,
                timeoutSeconds,
                failureThreshold,
                successThreshold,
                startPeriodSeconds,
            ].every((value) => Number.isInteger(value) && value >= 0)
        )
            problems.push(`${who}: the health check timings are whole numbers.`)
        else if (timeoutSeconds >= intervalSeconds && intervalSeconds > 0)
            problems.push(
                `${who}: the health check timeout must be shorter than its interval.`
            )
        if (!Number.isInteger(successThreshold) || successThreshold < 1)
            problems.push(
                `${who}: the health check success threshold is at least 1.`
            )
        if (
            port !== null &&
            (!Number.isInteger(port) || port < 1 || port > 65_535)
        )
            problems.push(
                `${who}: the health check port is from 1 to 65535, or empty for the first port.`
            )
    }
    const mounts = runner.volumes.map((volume) => volume.mountPath.trim())
    if (
        runner.volumes.some(
            (volume) =>
                !volume.mountPath.trim().startsWith('/') ||
                !Number.isInteger(volume.sizeGiB) ||
                volume.sizeGiB < 1
        )
    )
        problems.push(
            `${who}: a volume needs an absolute path like /data and a size of at least 1 GiB.`
        )
    else if (new Set(mounts).size !== mounts.length)
        problems.push(`${who} mounts two volumes at the same path.`)
    if (
        (runner.sysctls ?? []).some(
            (entry) => entry.key.trim() === '' || entry.value.trim() === ''
        )
    )
        problems.push(`${who}: a sysctl needs a name and a value.`)
    if (
        (runner.ulimits ?? []).some(
            (entry) =>
                entry.name.trim() === '' ||
                !Number.isInteger(entry.soft) ||
                !Number.isInteger(entry.hard) ||
                entry.soft < 0 ||
                entry.hard < 1
        )
    )
        problems.push(`${who}: a ulimit needs a name and whole-number limits.`)
    if (
        (runner.devices ?? []).some(
            (entry) => !entry.path.trim().startsWith('/')
        )
    )
        problems.push(`${who}: a device path is absolute, like /dev/fuse.`)
    if (
        !Number.isInteger(runner.restartAttempts ?? 0) ||
        (runner.restartAttempts ?? 0) < 0
    )
        problems.push(
            `${who}: restart attempts is a whole number of 0 or more.`
        )
    if (
        !Number.isInteger(runner.restartBackoffSeconds ?? 0) ||
        (runner.restartBackoffSeconds ?? 0) < 0
    )
        problems.push(
            `${who}: the restart backoff is a whole number of seconds.`
        )
    if (runner.user.trim() === '0' && runner.nonRoot)
        problems.push(
            `${who}: it cannot refuse to run as root and run as user 0.`
        )
    if ((runner.ulimits ?? []).some((entry) => entry.soft > entry.hard))
        problems.push(
            `${who}: a ulimit's soft limit is not above its hard limit.`
        )
    if (
        (runner.devices ?? []).some(
            (entry) => !/^[rwm]+$/.test(entry.permissions)
        )
    )
        problems.push(
            `${who}: device permissions are a combination of r, w and m.`
        )
    if (
        [...(runner.capAdd ?? []), ...(runner.capDrop ?? [])].some(
            (capability) => !/^[A-Z0-9_]+$/.test(capability)
        )
    )
        problems.push(
            `${who}: a capability is uppercase letters, digits and underscores.`
        )
    if (runner.kind === 'schedule') {
        const schedule = (runner.schedule ?? '').trim()
        if (schedule === '')
            problems.push(`${who}: a scheduled run needs a cron expression.`)
        else if (schedule.split(/\s+/).length !== 5)
            problems.push(
                `${who}: a schedule has five fields (minute, hour, day, month, weekday).`
            )
        if (
            runner.scheduleOverlap !== 'skip' &&
            runner.scheduleOverlap !== 'allow' &&
            runner.scheduleOverlap !== 'replace'
        )
            problems.push(
                `${who}: the overlap policy is skip, allow or replace.`
            )
    }
    if (runner.kind === 'job') {
        if (
            !Number.isInteger(runner.jobRetries ?? 0) ||
            (runner.jobRetries ?? 0) < 0
        )
            problems.push(`${who}: job retries is a whole number of 0 or more.`)
        if (
            !Number.isInteger(runner.jobTimeoutSeconds ?? 0) ||
            (runner.jobTimeoutSeconds ?? 0) < 0
        )
            problems.push(
                `${who}: the job timeout is a whole number of seconds.`
            )
        if (
            !Number.isInteger(runner.jobTtlSeconds ?? 0) ||
            (runner.jobTtlSeconds ?? 0) < 0
        )
            problems.push(
                `${who}: the finished-copy lifetime is a whole number of seconds.`
            )
    }
    if (runner.kind === 'function') {
        if (
            !Number.isInteger(runner.functionConcurrency ?? 0) ||
            (runner.functionConcurrency ?? 0) < 1
        )
            problems.push(`${who}: function concurrency is at least 1.`)
        if (
            !Number.isInteger(runner.functionMaxInstances ?? 0) ||
            (runner.functionMaxInstances ?? 0) < 1
        )
            problems.push(
                `${who}: the function's maximum copies is at least 1.`
            )
        if (
            !Number.isInteger(runner.functionIdleSeconds ?? 0) ||
            (runner.functionIdleSeconds ?? 0) < 10
        )
            problems.push(
                `${who}: the function's idle timeout is at least 10 seconds.`
            )
        if (
            !Number.isInteger(runner.functionTimeoutSeconds ?? 0) ||
            (runner.functionTimeoutSeconds ?? 0) < 1
        )
            problems.push(
                `${who}: the function's request timeout is at least 1 second.`
            )
    }
    if (runner.networkMode === 'host' && runner.volumes.length > 0)
        problems.push(
            `${who}: a host-network container cannot use managed volumes.`
        )
    return problems
}

/** "Long-running service, restarts after a crash, checks GET /health". */
export function describeRunner(runner: RunnerDecl): string {
    const kind =
        RUNNER_KINDS.find((entry) => entry.value === runner.kind)?.label ??
        runner.kind
    const support = runnerSupports(runner.kind)
    const parts: string[] = [kind]
    if (runner.engine !== 'auto')
        parts.push(
            runner.engine === 'swarm' ? 'on Swarm' : 'on one Docker host'
        )
    if (support.restart)
        parts.push(
            runner.restart === 'on-failure'
                ? 'restarts after a crash'
                : runner.restart === 'always'
                  ? 'always restarts'
                  : 'is not restarted'
        )
    if (support.health) {
        const { type, path, command, port, scheme, method } = runner.health
        const where = port === null ? '' : ` on ${String(port)}`
        const http = scheme === 'https' ? `HTTPS ${method}` : 'GET'
        parts.push(
            type === 'none'
                ? 'no health check'
                : type === 'http'
                  ? `checks ${http} ${path}${where}`
                  : type === 'tcp'
                    ? `checks its port${where}`
                    : `checks with ${command}`
        )
    }
    if (runner.volumes.length > 0)
        parts.push(
            `${String(runner.volumes.length)} volume${runner.volumes.length === 1 ? '' : 's'}`
        )
    if (runner.kind === 'schedule' && (runner.schedule ?? '').trim() !== '') {
        const overlap =
            runner.scheduleOverlap === 'allow'
                ? ', overlapping runs allowed'
                : runner.scheduleOverlap === 'replace'
                  ? ', the old run is replaced'
                  : ', a busy run is skipped'
        parts.push(`on the schedule ${runner.schedule?.trim() ?? ''}${overlap}`)
    }
    if (runner.kind === 'job' && (runner.jobRetries ?? 0) > 0)
        parts.push(
            `retries up to ${String(runner.jobRetries)} time${runner.jobRetries === 1 ? '' : 's'}`
        )
    if (runner.kind === 'function')
        parts.push(
            `${String(runner.functionConcurrency ?? 10)} request${runner.functionConcurrency === 1 ? '' : 's'} at once, up to ${String(runner.functionMaxInstances ?? 20)} copies`
        )
    if (runner.networkMode !== undefined && runner.networkMode !== 'default')
        parts.push(`on the ${runner.networkMode} network`)
    if (runner.init === true) parts.push('with an init process')
    return parts.join(', ')
}
