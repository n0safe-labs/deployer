import { Context, Effect, Exit } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'

export type TraefikAccessLogFormat = 'json' | 'common'

export type TraefikIngress = {
    /** Used only to read the container's logs; never exposed by a contract. */
    containerId: string
    name: string
    image: string
    accessLogEnabled: boolean
    accessLogFormat: TraefikAccessLogFormat | null
    writesToFile: boolean
    /**
     * True when the container carries the platform's ingress-role label. A
     * managed ingress is started by the supervisor/setup from a spec this
     * repository owns, so a missing access log means the running task is an
     * older spec that a reconcile will fix — not an operator prerequisite.
     */
    platformManaged: boolean
}

export type TraefikAccessLogDiscovery = {
    ingress: TraefikIngress | null
    /** Why the source is not usable, or null when it is. */
    reason: string | null
}

export type TraefikAccessLogBatch = {
    ingress: TraefikIngress
    lines: readonly string[]
}

export type TraefikAccessLogSourceShape = {
    readonly discover: () => Effect.Effect<
        TraefikAccessLogDiscovery,
        never,
        DockerEngine
    >
    readonly read: (
        since: Date,
        tail: number
    ) => Effect.Effect<TraefikAccessLogBatch | null, never, DockerEngine>
}

const INGRESS_ROLE_LABEL = 'deployer.platform.role'

function isTraefikContainer(container: {
    readonly Image?: string
    readonly Names?: readonly string[]
    readonly Labels?: Readonly<Record<string, string>>
}): boolean {
    if (container.Labels?.[INGRESS_ROLE_LABEL] === 'ingress') return true
    if (container.Image?.toLowerCase().includes('traefik') === true) return true
    return (
        container.Names?.some((name) =>
            name.toLowerCase().includes('traefik')
        ) ?? false
    )
}

function flagValue(args: readonly string[], name: string): string | null {
    const prefix = `--${name}=`
    for (const arg of args) {
        if (arg.startsWith(prefix)) return arg.slice(prefix.length)
    }
    return null
}

/** True only when the log is JSON on the container's stdout, which is what we parse. */
export function traefikAccessLogUsable(ingress: TraefikIngress): boolean {
    return (
        ingress.accessLogEnabled &&
        ingress.accessLogFormat === 'json' &&
        !ingress.writesToFile
    )
}

export function describeSource(ingress: TraefikIngress): string | null {
    if (!ingress.accessLogEnabled) {
        return ingress.platformManaged
            ? 'The platform-managed Traefik ingress is running an older spec without JSON access logs. Reconcile the ingress to apply the current platform spec (--accesslog=true --accesslog.format=json); no manual flags are needed.'
            : 'The Traefik ingress is running without access logs. Start it with --accesslog=true --accesslog.format=json, then restart the ingress.'
    }
    if (ingress.writesToFile) {
        return 'Traefik writes access logs to a file instead of its container stdout; the Requests collector reads the ingress container log stream.'
    }
    if (ingress.accessLogFormat !== 'json') {
        return ingress.platformManaged
            ? 'The platform-managed Traefik ingress is running an older spec with the common access-log format. Reconcile the ingress to apply the current platform spec (--accesslog.format=json); no manual flags are needed.'
            : 'Traefik access logs use the common format. Set --accesslog.format=json so the Requests page can read method, host, path, status, duration and bytes.'
    }
    return null
}

export function toTraefikIngress(
    containerId: string,
    listed: {
        readonly Image?: string
        readonly Names?: readonly string[]
        readonly Labels?: Readonly<Record<string, string>>
    },
    inspected: {
        readonly Name?: string
        readonly Args?: readonly string[]
        readonly Config?: {
            readonly Cmd?: readonly string[]
            readonly Image?: string
            readonly Labels?: Readonly<Record<string, string>>
        }
    }
): TraefikIngress {
    const args = [...(inspected.Args ?? []), ...(inspected.Config?.Cmd ?? [])]
    const accessLogArg = args.find(
        (arg) => arg === '--accesslog' || arg.startsWith('--accesslog=')
    )
    // Traefik accepts `--accesslog` (true) and `--accesslog=false`.
    const accessLogEnabled =
        accessLogArg === '--accesslog' ||
        accessLogArg?.toLowerCase() === '--accesslog=true'
    const formatValue = flagValue(args, 'accesslog.format')?.toLowerCase()
    const accessLogFormat: TraefikAccessLogFormat | null = !accessLogEnabled
        ? null
        : formatValue === 'json'
          ? 'json'
          : 'common'
    const filePath = flagValue(args, 'accesslog.filepath')
    const name =
        (inspected.Name ?? listed.Names?.[0] ?? containerId)
            .replace(/^\//, '')
            .split('.')[0] ?? containerId

    return {
        containerId,
        name,
        image: inspected.Config?.Image ?? listed.Image ?? 'traefik',
        accessLogEnabled,
        accessLogFormat,
        writesToFile: filePath !== null && filePath.trim() !== '',
        platformManaged:
            listed.Labels?.[INGRESS_ROLE_LABEL] === 'ingress' ||
            inspected.Config?.Labels?.[INGRESS_ROLE_LABEL] === 'ingress',
    }
}

/**
 * Reads the REAL ingress container's Docker stdout.
 *
 * Traefik's JSON access log goes to stdout by default when `--accesslog` is on;
 * that stream is the only source this module accepts. There is no synthetic event
 * and no fallback to Traefik's regular INFO log: a non-access-log line is ignored
 * by the parser.
 */
export class TraefikAccessLogSource extends Context.Service<
    TraefikAccessLogSource,
    TraefikAccessLogSourceShape
>()('runtime/TraefikAccessLogSource') {
    static readonly live = class TraefikAccessLogSourceImpl implements TraefikAccessLogSourceShape {
        discover(): ReturnType<TraefikAccessLogSourceShape['discover']> {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const container = yield* findIngress(docker)
                if (container === null) {
                    return {
                        ingress: null,
                        reason: 'No running Traefik ingress container was found on this node.',
                    }
                }

                const exit = yield* Effect.exit(
                    docker.containers.inspect(container.Id)
                )
                if (!Exit.isSuccess(exit)) {
                    yield* Effect.logWarning(
                        `Requests could not inspect the ingress container: ${String(exit)}`
                    )
                    return {
                        ingress: null,
                        reason: 'The Traefik ingress container could not be inspected; Docker did not answer.',
                    }
                }

                const ingress = toTraefikIngress(
                    container.Id,
                    container,
                    exit.value
                )
                return { ingress, reason: describeSource(ingress) }
            })
        }

        read(
            since: Date,
            tail: number
        ): ReturnType<TraefikAccessLogSourceShape['read']> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const discovery = yield* Effect.gen(function* () {
                    const container = yield* findIngress(docker)
                    if (container === null) return null
                    const inspected = yield* Effect.exit(
                        docker.containers.inspect(container.Id)
                    )
                    if (!Exit.isSuccess(inspected)) return null
                    return toTraefikIngress(
                        container.Id,
                        container,
                        inspected.value
                    )
                })
                if (discovery === null || !traefikAccessLogUsable(discovery)) {
                    return null
                }

                const text = yield* docker.logs
                    .read(discovery.containerId, {
                        stdout: true,
                        stderr: false,
                        tail,
                        since: Math.max(0, Math.floor(since.getTime() / 1000)),
                        timestamps: false,
                    })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Requests could not read the ingress log: ${String(error)}`
                            ).pipe(Effect.as(''))
                        )
                    )
                return {
                    ingress: discovery,
                    lines: text
                        .split(/\r?\n/)
                        .filter((line) => line.trim() !== ''),
                }
            })
        }
    }
}

function findIngress(docker: DockerEngineShape): Effect.Effect<{
    readonly Id: string
    readonly Image?: string
    readonly Names?: readonly string[]
    readonly Labels?: Readonly<Record<string, string>>
} | null> {
    return Effect.gen(function* () {
        const labelled = yield* docker.containers
            .list({
                all: false,
                filters: { label: [`${INGRESS_ROLE_LABEL}=ingress`] },
            })
            .pipe(Effect.catch(() => Effect.succeed([])))
        const all = yield* docker.containers
            .list({ all: false })
            .pipe(Effect.catch(() => Effect.succeed([])))
        const candidates = [...labelled, ...all].filter(isTraefikContainer)
        return candidates[0] ?? null
    })
}
