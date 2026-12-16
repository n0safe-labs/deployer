import { Context, Effect, Result, Stream } from 'effect'

import type {
    ContainerDetail,
    ContainerFiles,
    ContainerMetricHistory,
    ContainerProcesses,
    ContainerTerminalHistory,
    ContainerTerminalSessions,
} from '@deployer/bff-contracts'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { dockerContract } from '@deployer/runtime-contracts'

import { toFleetContainer } from '../../fleet/fleet.mappers'
import { ContainersClientsPort } from '../containers.clients.port'
import {
    isDenial,
    toContainerConfig,
    toMetricHistorySample,
    toMetricSample,
    toRuntimeFileWriteInput,
    toTerminalEvent,
    toTerminalHistory,
    toTerminalStoredSession,
} from '../containers.mappers'

function now(): string {
    return new Date().toISOString()
}

function iso(value: string | Date): string {
    return new Date(value).toISOString()
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * Read one block, recording whether it failed or was refused. A refusal means another pair of
 * eyes can open it; a failure means the runtime itself did not answer.
 */
function readBlock<T extends string, A, E, R>(
    notChecked: T[],
    denied: T[],
    name: T,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A | null, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) => {
            if (isDenial(error)) {
                denied.push(name)
            } else {
                notChecked.push(name)
            }
            return Effect.as(
                Effect.logWarning(
                    `Container block "${name}" not read: ${reasonOf(error)}`
                ),
                null
            )
        },
        onSuccess: (value) => Effect.succeed(value),
    })
}

class ContainersServiceImpl {
    /** One container: its identity from the entity store, its configuration from inspect. */
    detail(containerId: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: ContainerDetail['notChecked'] = []
            const denied: ContainerDetail['denied'] = []

            const [inspected, inspect] = yield* Effect.all(
                [
                    readBlock(
                        notChecked,
                        denied,
                        'container',
                        docker.entity.inspect({
                            kind: 'container',
                            id: containerId,
                        })
                    ),
                    readBlock(
                        notChecked,
                        denied,
                        'config',
                        docker.containers.inspect({
                            query: { containerId },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const container =
                inspected !== null &&
                inspected.kind === 'container' &&
                'name' in inspected
                    ? toFleetContainer(inspected)
                    : null

            return {
                container,
                config: inspect === null ? null : toContainerConfig(inspect),
                notChecked,
                denied,
                generatedAt: now(),
            }
        })
    }

    processes(containerId: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: ContainerProcesses['notChecked'] = []
            const denied: ContainerProcesses['denied'] = []

            const snapshot = yield* readBlock(
                notChecked,
                denied,
                'processes',
                docker.containers.processes.list({
                    query: { containerId },
                })
            )

            return {
                items: (snapshot?.data ?? []).map((entry) => ({
                    pid: entry.pid,
                    user: entry.user,
                    cpuPercent: entry.cpuPercent,
                    memoryPercent: entry.memoryPercent,
                    state: entry.state,
                    startedAt: entry.startedAt,
                    command: entry.command,
                })),
                notChecked,
                denied,
                generatedAt:
                    snapshot === null ? now() : iso(snapshot.generatedAt),
            }
        })
    }

    /** Every `container/metrics` event the engine emits for this container, as one screen-series. */
    metrics(containerId: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const events = yield* docker.runtime.stream({
                query: {
                    filter: {
                        source: { operator: 'eq', value: 'container' },
                        action: { operator: 'eq', value: 'metrics' },
                        containerId: { operator: 'eq', value: containerId },
                    },
                },
            })
            return Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            ).pipe(
                Stream.filterMap((event) => {
                    const sample = toMetricSample(event)
                    return sample === null
                        ? Result.fail(undefined)
                        : Result.succeed(sample)
                })
            )
        })
    }

    metricHistory(
        containerId: string,
        options: {
            readonly since?: string | undefined
            readonly until?: string | undefined
            readonly limit?: number | undefined
        } = {}
    ) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const history = yield* docker.containers.metricsHistory({
                query: {
                    containerId,
                    ...(options.since === undefined
                        ? {}
                        : { since: new Date(options.since) }),
                    ...(options.until === undefined
                        ? {}
                        : { until: new Date(options.until) }),
                    ...(options.limit === undefined
                        ? {}
                        : { limit: options.limit }),
                },
            })
            return {
                containerId: history.containerId,
                samples: history.samples.map(toMetricHistorySample),
                generatedAt: iso(history.generatedAt),
            } satisfies ContainerMetricHistory
        })
    }

    processSignal(input: {
        readonly containerId: string
        readonly pid: number
        readonly signal:
            | 'SIGTERM'
            | 'SIGKILL'
            | 'SIGHUP'
            | 'SIGINT'
            | 'SIGUSR1'
            | 'SIGUSR2'
            | 'SIGSTOP'
            | 'SIGCONT'
    }) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.processes.signal({
                containerId: input.containerId,
                pid: input.pid,
                signal: input.signal,
            })
            return { ok: ack.body.ok }
        })
    }

    files(containerId: string, path: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: ContainerFiles['notChecked'] = []
            const denied: ContainerFiles['denied'] = []

            const listing = yield* readBlock(
                notChecked,
                denied,
                'files',
                docker.containers.filesystem.list({
                    query: {
                        containerId,
                        ...(path === undefined ? {} : { path }),
                    },
                })
            )

            return {
                containerId,
                path: listing?.path ?? path ?? '/',
                entries: (listing?.entries ?? []).map((entry) => ({
                    path: entry.path,
                    type: entry.type,
                    size: entry.size,
                    permissions: entry.permissions,
                    owner: entry.owner,
                    updatedAt: entry.updatedAt,
                })),
                notChecked,
                denied,
                generatedAt:
                    listing === null ? now() : iso(listing.generatedAt),
            }
        })
    }

    readFile(containerId: string, path: string, maxBytes: number | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const file = yield* docker.containers.filesystem.read({
                query: {
                    containerId,
                    path,
                    ...(maxBytes === undefined ? {} : { maxBytes }),
                },
            })
            return {
                containerId: file.containerId,
                path: file.path,
                encoding: file.encoding,
                content: file.content,
                notChecked: [],
                denied: [],
                generatedAt: iso(file.generatedAt),
            }
        })
    }

    writeFile(input: {
        containerId: string
        path: string
        content: string
        createParents?: boolean | undefined
        encoding?: 'utf8' | 'base64' | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.filesystem.write(
                toRuntimeFileWriteInput(input)
            )
            return { ok: ack.body.ok }
        })
    }

    deletePath(containerId: string, path: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.filesystem.deletePath({
                containerId,
                path,
            })
            return { ok: ack.body.ok }
        })
    }

    createDirectory(containerId: string, path: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.filesystem.createDirectory({
                containerId,
                path,
            })
            return { ok: ack.body.ok }
        })
    }

    terminalOpen(input: {
        containerId: string
        shell?: 'bash' | 'sh' | 'zsh' | 'ash' | undefined
        user?: string | undefined
        workingDir?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const session = yield* docker.containers.terminal.open({
                containerId: input.containerId,
                ...(input.shell === undefined ? {} : { shell: input.shell }),
                ...(input.user === undefined ? {} : { user: input.user }),
                ...(input.workingDir === undefined
                    ? {}
                    : { workingDir: input.workingDir }),
            })
            return {
                sessionId: session.body.sessionId,
                containerId: session.body.containerId,
                shell: session.body.shell,
                user: session.body.user,
                workingDir: session.body.workingDir,
                openedAt: iso(session.body.openedAt),
            }
        })
    }

    /** The session's output events, as the terminal screen consumes them. */
    terminalStream(sessionId: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const events = yield* docker.containers.terminal.stream({
                query: { sessionId },
            })
            return Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            ).pipe(Stream.map(toTerminalEvent))
        })
    }

    terminalInput(sessionId: string, input: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.terminal.sendInput({
                sessionId,
                input,
            })
            return { ok: ack.body.ok }
        })
    }

    terminalClose(sessionId: string) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.terminal.close({ sessionId })
            return { ok: ack.body.ok }
        })
    }

    terminalResize(input: {
        readonly sessionId: string
        readonly cols: number
        readonly rows: number
    }) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const ack = yield* docker.containers.terminal.resize({
                sessionId: input.sessionId,
                cols: input.cols,
                rows: input.rows,
            })
            return { ok: ack.body.ok }
        })
    }

    terminalSessions(containerId: string, limit?: number) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const snapshot = yield* docker.containers.terminal.sessions({
                query: {
                    containerId,
                    ...(limit === undefined ? {} : { limit }),
                },
            })
            return {
                containerId: snapshot.containerId,
                generatedAt: iso(snapshot.generatedAt),
                sessions: snapshot.sessions.map(toTerminalStoredSession),
            } satisfies ContainerTerminalSessions
        })
    }

    terminalHistory(
        sessionId: string,
        options: {
            readonly afterSequence?: number | undefined
            readonly limit?: number | undefined
        } = {}
    ) {
        return Effect.gen(function* () {
            const clients = yield* ContainersClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const snapshot = yield* docker.containers.terminal.history({
                query: {
                    sessionId,
                    ...(options.afterSequence === undefined
                        ? {}
                        : { afterSequence: options.afterSequence }),
                    ...(options.limit === undefined
                        ? {}
                        : { limit: options.limit }),
                },
            })
            return toTerminalHistory(
                snapshot
            ) satisfies ContainerTerminalHistory
        })
    }
}

export type ContainersServiceShape = ContainersServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class ContainersService extends Context.Service<
    ContainersService,
    ContainersServiceShape
>()('bff/ContainersService') {
    static readonly live = ContainersServiceImpl
}
