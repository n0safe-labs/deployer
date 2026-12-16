import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type {
    DockerContainerTerminalCloseBodyInput,
    DockerContainerTerminalInputBodyInput,
    DockerContainerTerminalOpenBodyInput,
    DockerContainerTerminalResizeBodyInput,
    DockerContainerTerminalStreamQueryInput,
} from '@deployer/runtime-contracts/modules/docker/containers/shared'

import {
    TerminalSessionManager,
    type TerminalHistoryPersistencePort,
} from './docker-terminal-session-manager/docker-terminal-session-manager'

import type { TerminalSessionEvent } from './container-runtime-helpers/container-runtime-helpers'
import type { Stream } from 'effect'

export type DockerTerminalSessionsShape = {
    readonly open: (
        input: DockerContainerTerminalOpenBodyInput
    ) => Effect.Effect<
        Awaited<
            ReturnType<TerminalSessionManager['openContainerTerminalSession']>
        >,
        unknown,
        DockerEngine
    >
    /** The session's output as a Stream; fails with NotFound when there is no such session. */
    readonly stream: (
        input: DockerContainerTerminalStreamQueryInput
    ) => Effect.Effect<Stream.Stream<TerminalSessionEvent, unknown>, unknown>
    readonly events: (input: {
        sessionId: string
        afterSequence?: number
    }) => Effect.Effect<
        ReturnType<
            TerminalSessionManager['listContainerTerminalSessionEvents']
        >,
        unknown
    >
    readonly sendInput: (
        input: DockerContainerTerminalInputBodyInput
    ) => Effect.Effect<
        Awaited<
            ReturnType<TerminalSessionManager['sendContainerTerminalInput']>
        >,
        unknown
    >
    readonly resize: (
        input: DockerContainerTerminalResizeBodyInput
    ) => Effect.Effect<
        Awaited<
            ReturnType<TerminalSessionManager['resizeContainerTerminalSession']>
        >,
        unknown
    >
    readonly close: (
        input: DockerContainerTerminalCloseBodyInput
    ) => Effect.Effect<
        Awaited<
            ReturnType<TerminalSessionManager['closeContainerTerminalSession']>
        >,
        unknown
    >
    /** The session ids this replica holds: announced as mesh keys so a call about a session reaches the node that owns it. */
    readonly sessionIds: () => readonly string[]
    /** Close every open session and clear their timers (the application is shutting down). */
    readonly shutdown: Effect.Effect<void>
}

/**
 * Build the container terminal-session service over one manager. `persistence` is the durable history port; the
 * default (`live` without an argument) keeps the in-memory behaviour used by isolated tests.
 */
export function createDockerTerminalSessions(
    persistence?: TerminalHistoryPersistencePort
): DockerTerminalSessionsShape {
    const manager = new TerminalSessionManager({ persistence })
    return {
        open: (input) =>
            Effect.flatMap(DockerEngine, (engine) =>
                Effect.try({
                    try: () =>
                        manager.openContainerTerminalSession(input, engine),
                    catch: (error) => error,
                })
            ),
        stream: (input) =>
            Effect.try({
                try: () => manager.streamContainerTerminalSession(input),
                catch: (error) => error,
            }),
        events: (input) =>
            Effect.try({
                try: () => manager.listContainerTerminalSessionEvents(input),
                catch: (error) => error,
            }),
        sendInput: (input) =>
            Effect.tryPromise({
                try: () => manager.sendContainerTerminalInput(input),
                catch: (error) => error,
            }),
        resize: (input) =>
            Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result =
                        await manager.resizeContainerTerminalSession(input)
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            }),
        close: (input) =>
            Effect.try({
                try: () => manager.closeContainerTerminalSession(input),
                catch: (error) => error,
            }),
        sessionIds: () => manager.sessionIds(),
        shutdown: Effect.sync(() => {
            manager.shutdown()
        }),
    }
}

/**
 * The container terminal sessions. A constant whose sessions live in one manager created with it; the docker
 * engine is yielded from the Effect context when a session is opened and kept on the session for its later calls.
 */
export class DockerTerminalSessions extends Context.Service<
    DockerTerminalSessions,
    DockerTerminalSessionsShape
>()('runtime/DockerTerminalSessions') {
    static readonly live: DockerTerminalSessionsShape =
        createDockerTerminalSessions()
}
