/**
 * The handful of Docker Engine calls the agent needs, through dockerode.
 *
 * One SDK, always: the engine speaks more than these eight endpoints and dockerode already knows the transport (unix
 * socket or TCP), the API prefix, the per-call status codes and the JSON shapes. A hand-rolled `fetch({ unix })` client
 * re-implemented that — and drifted, because nothing checks a raw path against the engine's API.
 *
 * This stays a port (`DockerEngineShape`), so every test runs against an in-memory engine and every failure is a typed
 * `DockerEngineError` instead of a thrown exception.
 */

import Docker from 'dockerode'
import { Context, Data, Effect } from 'effect'

import {
    framesOfPayload,
    logFrames,
    type LogFrame,
} from '../log-frames/log-frames'

/** The most output an exec probe may carry back; the probe never stores it. */
const MAX_EXEC_BYTES = 16 * 1024

export type ContainerSummary = {
    readonly id: string
    readonly running: boolean
    readonly labels: Record<string, string>
    /** Networks the container is currently attached to. */
    readonly networks: string[]
    /** IPv4 addresses the engine assigned on each network, already stripped of the prefix. */
    readonly networkAddresses: Readonly<Record<string, readonly string[]>>
    /** Container ports (`80/tcp`) the engine currently publishes on the host. */
    readonly publishedPorts: string[]
    /** Docker's own healthcheck verdict; `none` when the container declares no healthcheck. */
    readonly health: 'healthy' | 'unhealthy' | 'starting' | 'none'
    /**
     * The command Docker runs for the healthcheck, when it declares a shell test.
     * A probe may only re-run THIS command; the service socket is not a shell.
     */
    readonly healthcheckCommand: string | null
    /** The newest healthcheck result, when Docker recorded one. */
    readonly healthLog: {
        readonly start: string | null
        readonly end: string | null
        readonly exitCode: number | null
    } | null
}

/** One Swarm task on this node, reduced to the policy labels and the addresses a jump selects. */
export type SwarmTaskSummary = {
    readonly id: string
    readonly serviceId: string
    readonly nodeId: string | null
    readonly desiredState: string | null
    readonly state: string | null
    /** Container-level labels (`ContainerSpec.Labels`), where the runtime writes the policy. */
    readonly labels: Record<string, string>
    /** IPv4 addresses per network attachment, stripped of the prefix. */
    readonly networkAddresses: Readonly<Record<string, readonly string[]>>
}

/** One Swarm service, reduced to the labels that declare a workload policy. */
export type SwarmServiceSummary = {
    readonly id: string
    readonly name: string
    readonly labels: Record<string, string>
    readonly containerLabels: Record<string, string>
}

/** One engine network, reduced to what the executor needs to resolve a boundary subnet. */
export type DockerNetworkSummary = {
    readonly id: string
    readonly name: string
    readonly driver: string
    readonly internal: boolean
    readonly labels: Record<string, string>
    readonly subnets: readonly string[]
}

/** The fields a log selector needs from the engine's container list. */
export type ContainerLogSummary = {
    readonly id: string
    /** Names as the engine reports them, without the leading slash. */
    readonly names: readonly string[]
    readonly labels: Record<string, string>
    readonly running: boolean
}

export type ContainerLogOptions = {
    readonly tail?: number
    readonly follow?: boolean
    readonly since?: string
    /** Prefix each line with the engine's RFC 3339 timestamp. */
    readonly timestamps?: boolean
}

/** One bounded `docker exec` result. The output is capped and never stored by the probe. */
export type ContainerExecResult = {
    readonly exitCode: number | null
    readonly output: string
    readonly timedOut: boolean
}

/** The engine refused a call (`status`), or the socket itself failed (`status` 0). */
export class DockerEngineError extends Data.TaggedError('DockerEngineError')<{
    readonly status: number
    readonly message: string
}> {}

export type DockerEngineShape = {
    readonly inspectContainer: (
        name: string
    ) => Effect.Effect<ContainerSummary | null, DockerEngineError>
    /** Every container of this engine (`all: true`), reduced to what a log selector reads. */
    readonly listContainers: () => Effect.Effect<
        ContainerLogSummary[],
        DockerEngineError
    >
    /**
     * One container's output as tagged lines. A failed call fails the Effect; a stream that ends closes the iterator. The
     * caller's `return` destroys the engine stream.
     */
    readonly containerLogs: (
        idOrName: string,
        options?: ContainerLogOptions
    ) => Effect.Effect<AsyncIterable<LogFrame>, DockerEngineError>
    /**
     * Run one shell command inside a container, bounded by the caller's deadline.
     *
     * The container's own shell is what makes an HTTP probe possible for an image
     * without a healthcheck. A timeout closes the stream; Docker has no portable
     * kill for an exec, so the result says `timedOut` instead of pretending the
     * command stopped.
     */
    readonly execInContainer: (
        idOrName: string,
        command: string,
        timeoutMs: number
    ) => Effect.Effect<ContainerExecResult, DockerEngineError>
    /** The engine's own Swarm node id, or null when it is not a Swarm member. */
    readonly swarmNodeId: () => Effect.Effect<string | null, DockerEngineError>
    /** Every network on this engine, reduced to names, labels and IPv4 subnets. */
    readonly listNetworks: () => Effect.Effect<
        DockerNetworkSummary[],
        DockerEngineError
    >
    /** Every Swarm service, reduced to the labels that declare a workload policy. */
    readonly listServices: () => Effect.Effect<
        SwarmServiceSummary[],
        DockerEngineError
    >
    /** Swarm tasks (optionally for one service), with the addresses a jump selects. */
    readonly listTasks: (filter?: {
        readonly service?: string
    }) => Effect.Effect<SwarmTaskSummary[], DockerEngineError>
    readonly createContainer: (
        name: string,
        spec: Record<string, unknown>
    ) => Effect.Effect<string, DockerEngineError>
    readonly startContainer: (
        id: string
    ) => Effect.Effect<void, DockerEngineError>
    /**
     * Wait for a container to stop and answer its exit code, or null when
     * the engine gave no status code. Optional so existing fakes keep working;
     * the runtime admin job executor requires it for live execution.
     */
    readonly waitContainer?: (
        id: string
    ) => Effect.Effect<number | null, DockerEngineError>
    readonly removeContainer: (
        id: string
    ) => Effect.Effect<void, DockerEngineError>
    readonly imageExists: (
        image: string
    ) => Effect.Effect<boolean, DockerEngineError>
    readonly pullImage: (
        image: string
    ) => Effect.Effect<void, DockerEngineError>
    readonly networkExists: (
        name: string
    ) => Effect.Effect<boolean, DockerEngineError>
    /** Name of a RUNNING container publishing `address:port` on the host, or null. */
    readonly findPortHolder: (
        address: string,
        port: number
    ) => Effect.Effect<string | null, DockerEngineError>
}

/** Where the engine listens. Defaults to the unix socket every engine mounts; a dev proxy can override it. */
export class DockerSocket extends Context.Service<
    DockerSocket,
    { readonly socketPath: string }
>()('node-agent/DockerSocket') {
    static readonly live = class DockerSocketImpl {
        socketPath =
            process.env.NODE_AGENT_DOCKER_SOCKET ?? '/var/run/docker.sock'
    }
}

/** The engine the converger talks to; the module binds it to the socket. */
export class DockerEngine extends Context.Service<
    DockerEngine,
    DockerEngineShape
>()('node-agent/DockerEngine') {}

/** dockerode's rejection: an HTTP status plus the engine's own JSON `message` when it sent one. */
type EngineFailure = Error & {
    readonly statusCode?: number
    readonly json?: { readonly message?: string }
}

const toEngineError = (error: unknown): DockerEngineError => {
    const failure = error as EngineFailure
    const message = failure.json?.message ?? failure.message
    return new DockerEngineError({ status: failure.statusCode ?? 0, message })
}

/** Docker's health string, narrowed; an absent healthcheck is `none`, not `unknown`. */
function healthOf(value: unknown): ContainerSummary['health'] {
    switch (value) {
        case 'healthy':
        case 'unhealthy':
        case 'starting':
            return value
        default:
            return 'none'
    }
}

/**
 * The shell command a container's healthcheck runs.
 *
 * Only `CMD-SHELL` has one command string; a `CMD` test is an argv array and is
 * joined for comparison. `NONE` and an absent test are null: there is nothing to
 * re-run, so a command probe is refused.
 */
function healthcheckCommandOf(value: unknown): string | null {
    if (!Array.isArray(value) || value.length < 2) return null
    const parts: readonly unknown[] = value as readonly unknown[]
    const kind = parts[0]
    if (kind === 'CMD-SHELL' && typeof parts[1] === 'string') return parts[1]
    if (kind === 'CMD') {
        return parts
            .slice(1)
            .filter((part): part is string => typeof part === 'string')
            .join(' ')
    }
    return null
}

/** The newest healthcheck log entry, when Docker recorded one. */
function healthLogOf(value: unknown): ContainerSummary['healthLog'] {
    if (!Array.isArray(value) || value.length === 0) return null
    const latest = value[value.length - 1] as {
        readonly Start?: unknown
        readonly End?: unknown
        readonly ExitCode?: unknown
    }
    return {
        start: typeof latest.Start === 'string' ? latest.Start : null,
        end: typeof latest.End === 'string' ? latest.End : null,
        exitCode: typeof latest.ExitCode === 'number' ? latest.ExitCode : null,
    }
}

/** The IPv4 address without its prefix, or null for an IPv6/absent value. */
function ipv4Of(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const [address] = value.split('/')
    if (address === undefined || address === '' || address.includes(':'))
        return null
    return address
}

/** Container inspect's `NetworkSettings.Networks`: one IPv4 per attached network. */
function containerAddressesOf(
    value: unknown
): Record<string, readonly string[]> {
    if (typeof value !== 'object' || value === null) return {}
    const addresses: Record<string, string[]> = {}
    for (const [name, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        const address =
            typeof entry === 'object' && entry !== null
                ? ipv4Of((entry as { IPAddress?: unknown }).IPAddress)
                : null
        if (address !== null) addresses[name] = [address]
    }
    return addresses
}

/** A task's `NetworksAttachments`: every IPv4 address, grouped by network. */
function taskAddressesOf(value: unknown): Record<string, readonly string[]> {
    if (!Array.isArray(value)) return {}
    const addresses: Record<string, string[]> = {}
    for (const entry of value) {
        if (typeof entry !== 'object' || entry === null) continue
        const attachment = entry as {
            readonly Network?: {
                readonly ID?: unknown
                readonly Spec?: { readonly Name?: unknown }
            }
            readonly Addresses?: unknown
        }
        const name =
            typeof attachment.Network?.Spec?.Name === 'string'
                ? attachment.Network.Spec.Name
                : typeof attachment.Network?.ID === 'string'
                  ? attachment.Network.ID
                  : null
        if (name === null || !Array.isArray(attachment.Addresses)) continue
        const found = attachment.Addresses.map((address) =>
            ipv4Of(address)
        ).filter((address): address is string => address !== null)
        if (found.length > 0) addresses[name] = found
    }
    return addresses
}

/** A call that may legitimately answer `not found` (the engine's 404) instead of failing. */
const attempt = <A>(call: () => Promise<A>) =>
    Effect.tryPromise({ try: call, catch: toEngineError })

const optional = <A>(
    call: () => Promise<A>,
    status: number
): Effect.Effect<A | null, DockerEngineError> =>
    Effect.catchIf(
        attempt(call),
        (error) => error.status === status,
        () => Effect.succeed(null)
    )

const isAsyncChunks = (value: unknown): value is AsyncIterable<unknown> =>
    typeof value === 'object' && value !== null && Symbol.asyncIterator in value

/** The frames of a payload the engine answered inline, as an iterator like the followed form. */
async function* inlineFrames(
    frames: readonly LogFrame[]
): AsyncGenerator<LogFrame> {
    // Async to match the streamed form's iterator, even when the engine answered everything at once.
    await Promise.resolve()
    yield* frames
}

/** Engine client over the socket dockerode opens. */
export const SocketDockerEngine = {
    /** Build the engine for one socket path; the module reads it from `DockerSocket`. */
    live: (socketPath: string): DockerEngineShape => {
        const client = new Docker({ socketPath })

        return {
            inspectContainer: (name) =>
                Effect.map(
                    optional(() => client.getContainer(name).inspect(), 404),
                    (body): ContainerSummary | null =>
                        body === null
                            ? null
                            : {
                                  id: body.Id,
                                  /* eslint-disable @typescript-eslint/no-unnecessary-condition --
									   dockerode types these as always present; the ENGINE answers `null` for an exposed-but-unpublished
									   port (`"80/tcp": null`) and for a container without labels, so each guard is load-bearing. */
                                  running: body.State?.Running,
                                  labels: body.Config?.Labels ?? {},
                                  networks: Object.keys(
                                      body.NetworkSettings?.Networks ?? {}
                                  ),
                                  networkAddresses: containerAddressesOf(
                                      body.NetworkSettings?.Networks
                                  ),
                                  publishedPorts: Object.entries(
                                      body.NetworkSettings?.Ports ?? {}
                                  )
                                      .filter(
                                          ([, bindings]) =>
                                              (bindings ?? []).length > 0
                                      )
                                      .map(([port]) => port),
                                  health: healthOf(body.State?.Health?.Status),
                                  healthcheckCommand: healthcheckCommandOf(
                                      body.Config?.Healthcheck?.Test
                                  ),
                                  healthLog: healthLogOf(
                                      body.State?.Health?.Log
                                  ),
                                  /* eslint-enable @typescript-eslint/no-unnecessary-condition */
                              }
                ),

            listContainers: () =>
                Effect.map(
                    attempt(() => client.listContainers({ all: true })),
                    (containers): ContainerLogSummary[] =>
                        containers.map((container) => ({
                            id: container.Id,
                            /* eslint-disable @typescript-eslint/no-unnecessary-condition --
                               dockerode types Names/Labels as always present; the engine omits them for a container
                               created before labels existed, so the guards keep the selector total. */
                            names: (container.Names ?? []).map((name) =>
                                name.replace(/^\//, '')
                            ),
                            labels: container.Labels ?? {},
                            /* eslint-enable @typescript-eslint/no-unnecessary-condition */
                            running: container.State === 'running',
                        }))
                ),

            containerLogs: (idOrName, options = {}) =>
                attempt(async () => {
                    const raw: unknown = await (
                        client.getContainer(idOrName).logs as (
                            opts: Record<string, unknown>
                        ) => Promise<unknown>
                    )({
                        stdout: true,
                        stderr: true,
                        tail: options.tail ?? 200,
                        follow: options.follow === true,
                        ...(options.since === undefined
                            ? {}
                            : { since: options.since }),
                        ...(options.timestamps === undefined
                            ? {}
                            : { timestamps: options.timestamps }),
                    })
                    if (
                        typeof raw === 'string' ||
                        Buffer.isBuffer(raw) ||
                        raw instanceof Uint8Array
                    ) {
                        const payload =
                            typeof raw === 'string'
                                ? Buffer.from(raw, 'utf8')
                                : Buffer.from(raw)
                        return inlineFrames(framesOfPayload(payload))
                    }
                    if (!isAsyncChunks(raw)) {
                        throw new Error(
                            'container.logs() returned an unexpected non-stream value'
                        )
                    }
                    return logFrames(raw)
                }),

            execInContainer: (idOrName, command, timeoutMs) =>
                attempt(async () => {
                    const container = client.getContainer(idOrName)
                    const exec = await (
                        container.exec as (
                            options: Record<string, unknown>
                        ) => Promise<{
                            start: (
                                options: Record<string, unknown>
                            ) => Promise<NodeJS.ReadableStream>
                            inspect: () => Promise<{
                                ExitCode?: number | null
                            }>
                        }>
                    )({
                        Cmd: ['sh', '-c', command],
                        AttachStdout: true,
                        AttachStderr: true,
                    })
                    const stream = await exec.start({
                        hijack: true,
                        stdin: false,
                    })
                    const chunks: Buffer[] = []
                    let bytes = 0
                    const collect = (chunk: unknown): void => {
                        if (bytes >= MAX_EXEC_BYTES) return
                        const buffer = Buffer.isBuffer(chunk)
                            ? chunk
                            : Buffer.from(String(chunk))
                        const room = MAX_EXEC_BYTES - bytes
                        chunks.push(buffer.subarray(0, room))
                        bytes += Math.min(buffer.length, room)
                    }
                    const finished = new Promise<'ended' | 'timeout'>(
                        (resolve) => {
                            const timer = setTimeout(() => {
                                ;(
                                    stream as unknown as {
                                        destroy: () => void
                                    }
                                ).destroy()
                                resolve('timeout')
                            }, timeoutMs)
                            stream.on('data', collect)
                            stream.once('end', () => {
                                clearTimeout(timer)
                                resolve('ended')
                            })
                            stream.once('error', () => {
                                clearTimeout(timer)
                                resolve('ended')
                            })
                        }
                    )
                    const outcome = await finished
                    const info =
                        outcome === 'timeout'
                            ? null
                            : await Promise.race([
                                  exec.inspect(),
                                  new Promise<null>((resolve) => {
                                      setTimeout(() => {
                                          resolve(null)
                                      }, 1_000)
                                  }),
                              ])
                    return {
                        exitCode:
                            info !== null && typeof info.ExitCode === 'number'
                                ? info.ExitCode
                                : null,
                        output: Buffer.concat(chunks).toString('utf8'),
                        timedOut: outcome === 'timeout',
                    }
                }),

            swarmNodeId: () =>
                Effect.map(
                    attempt(() => client.info()),
                    (info): string | null => {
                        // dockerode types `info()` as an untyped object: the Swarm section is absent on a standalone
                        // engine and `NodeID` is absent on an engine that has not joined yet.
                        const swarm = (info as { Swarm?: { NodeID?: unknown } })
                            .Swarm
                        return typeof swarm?.NodeID === 'string' &&
                            swarm.NodeID.length > 0
                            ? swarm.NodeID
                            : null
                    }
                ),

            listNetworks: () =>
                Effect.map(
                    attempt(() => client.listNetworks()),
                    (networks): DockerNetworkSummary[] =>
                        networks.map((network) => ({
                            id: network.Id,
                            name: network.Name,
                            driver: network.Driver,
                            internal: network.Internal,
                            labels: network.Labels ?? {},
                            subnets: (network.IPAM?.Config ?? [])
                                .map((config) =>
                                    typeof config.Subnet === 'string'
                                        ? config.Subnet
                                        : null
                                )
                                .filter(
                                    (subnet): subnet is string =>
                                        subnet !== null && !subnet.includes(':')
                                ),
                        }))
                ),

            listServices: () =>
                Effect.map(
                    attempt(() => client.listServices()),
                    (services): SwarmServiceSummary[] =>
                        services.map((service) => ({
                            id: service.ID,
                            name: service.Spec?.Name ?? '',
                            labels: service.Spec?.Labels ?? {},
                            containerLabels:
                                (
                                    service.Spec?.TaskTemplate as
                                        | {
                                              ContainerSpec?: {
                                                  Labels?: Record<
                                                      string,
                                                      string
                                                  >
                                              }
                                          }
                                        | undefined
                                )?.ContainerSpec?.Labels ?? {},
                        }))
                ),

            listTasks: (filter = {}) =>
                Effect.map(
                    attempt(() =>
                        client.listTasks(
                            filter.service === undefined
                                ? {}
                                : { filters: { service: [filter.service] } }
                        )
                    ),
                    (tasks): SwarmTaskSummary[] =>
                        /* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- dockerode's listTasks() is untyped in its public types. */
                        tasks.map((task) => ({
                            id: task.ID,
                            serviceId: task.ServiceID ?? '',
                            nodeId:
                                typeof task.NodeID === 'string' &&
                                task.NodeID.length > 0
                                    ? task.NodeID
                                    : null,
                            desiredState:
                                typeof task.DesiredState === 'string'
                                    ? task.DesiredState
                                    : null,
                            state:
                                typeof task.Status?.State === 'string'
                                    ? task.Status.State
                                    : null,
                            labels: task.Spec?.ContainerSpec?.Labels ?? {},
                            networkAddresses: taskAddressesOf(
                                task.NetworksAttachments
                            ),
                        }))
                ),

            createContainer: (name, spec) =>
                Effect.map(
                    attempt(() => client.createContainer({ ...spec, name })),
                    (created) => created.id
                ),

            startContainer: (id) =>
                // 304 is "already running", which is what was asked for.
                Effect.asVoid(
                    optional(() => client.getContainer(id).start(), 304)
                ),

            waitContainer: (id) =>
                attempt(async () => {
                    const body = (await client.getContainer(id).wait()) as
                        { readonly StatusCode?: unknown } | null | undefined
                    return typeof body?.StatusCode === 'number'
                        ? body.StatusCode
                        : null
                }),

            removeContainer: (id) =>
                // 404 is "already gone", which is what was asked for.
                Effect.asVoid(
                    optional(
                        () => client.getContainer(id).remove({ force: true }),
                        404
                    )
                ),

            imageExists: (image) =>
                Effect.map(
                    optional(() => client.getImage(image).inspect(), 404),
                    (image) => image !== null
                ),

            pullImage: (image) =>
                attempt(
                    () =>
                        new Promise<void>((resolve, reject) => {
                            void client.pull(
                                image,
                                {},
                                (
                                    error: Error | null,
                                    stream?: NodeJS.ReadableStream
                                ) => {
                                    if (error !== null) {
                                        reject(error)
                                        return
                                    }
                                    if (stream === undefined) {
                                        reject(
                                            new Error(
                                                `pull ${image}: the engine opened no stream`
                                            )
                                        )
                                        return
                                    }
                                    // The engine streams progress; the pull is only finished when the stream is, and a failed layer
                                    // arrives as a `{"error":…}` line on that same stream.
                                    stream.on('data', (chunk: Buffer) => {
                                        const line = chunk.toString('utf8')
                                        if (!line.includes('"error"')) return
                                        // The engine reports a failed layer as a line on the progress stream, not as an HTTP status.
                                        const failure = new Error(
                                            `pull ${image}: ${line.trim()}`
                                        ) as Error & { statusCode: number }
                                        failure.statusCode = 500
                                        reject(failure)
                                    })
                                    stream.on('end', () => {
                                        resolve()
                                    })
                                    stream.on(
                                        'error',
                                        (streamError: unknown) => {
                                            reject(
                                                streamError instanceof Error
                                                    ? streamError
                                                    : new Error(
                                                          String(streamError)
                                                      )
                                            )
                                        }
                                    )
                                }
                            )
                        })
                ),

            networkExists: (name) =>
                Effect.map(
                    optional(() => client.getNetwork(name).inspect(), 404),
                    (network) => network !== null
                ),

            findPortHolder: (address, port) =>
                Effect.map(
                    attempt(() => client.listContainers()),
                    (containers) => {
                        const wildcard = new Set(['', '0.0.0.0', '::'])
                        for (const container of containers) {
                            const holds = container.Ports.some(
                                (published) =>
                                    published.Type === 'tcp' &&
                                    published.PublicPort === port &&
                                    (wildcard.has(published.IP) ||
                                        wildcard.has(address) ||
                                        published.IP === address)
                            )
                            if (holds)
                                return (
                                    container.Names[0] ?? 'unknown'
                                ).replace(/^\//, '')
                        }
                        return null
                    }
                ),
        }
    },
}
