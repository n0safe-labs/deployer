import { Effect, Stream } from 'effect'

import type {
    DockerContainerLogEntry,
    DockerContainerProcessEntry,
} from '@deployer/contracts-entities'
import type {
    DockerContainerLogsStreamQueryInput,
    DockerContainerProcessLogsStreamQueryInput,
    DockerContainerProcessesStreamQueryInput,
    DockerContainerTerminalStreamQueryInput,
} from '@deployer/runtime-contracts/modules/docker/containers/shared'

import {
    DockerContainerAccess,
    type ContainerAccessServices,
    type DockerContainerAccessShape,
    type TerminalStreamEvent,
} from './docker-container-access/docker-container-access'

/** The four container streams a handler returns. */
export type DockerContainerStreamsShape = {
    readonly streamContainerLogs: (
        input: DockerContainerLogsStreamQueryInput
    ) => Stream.Stream<
        DockerContainerLogEntry,
        unknown,
        ContainerAccessServices | typeof DockerContainerAccess.Identifier
    >
    readonly streamContainerProcesses: (
        input: DockerContainerProcessesStreamQueryInput
    ) => Stream.Stream<
        { generatedAt: string; data: DockerContainerProcessEntry[] },
        unknown,
        ContainerAccessServices | typeof DockerContainerAccess.Identifier
    >
    readonly streamContainerProcessLogs: (
        input: DockerContainerProcessLogsStreamQueryInput
    ) => Stream.Stream<
        DockerContainerLogEntry,
        unknown,
        ContainerAccessServices | typeof DockerContainerAccess.Identifier
    >
    readonly streamContainerTerminalSession: (
        input: DockerContainerTerminalStreamQueryInput
    ) => Stream.Stream<
        TerminalStreamEvent,
        unknown,
        ContainerAccessServices | typeof DockerContainerAccess.Identifier
    >
}

/**
 * The container streams, read straight off the access service.
 *
 * ── WHY THERE IS NO HOST AND NO RxJS HERE ANYMORE ───────────────────────────
 * This used to wrap each stream in `defer(...).pipe(switchMap(...))` over an
 * `Observable`, because an oRPC `.handler()` could only return one. The wrapper needed an
 * `EffectHost` to run the access effect and unwrap its `Observable`, which put a runtime
 * bridge in the middle of an Effect codebase.
 *
 * The access service returns a `Stream` now, so `Stream.unwrap` does the same job: the
 * effect runs per SUBSCRIPTION, and its stream becomes the stream. The services stay in
 * `R`, so the procedure's own environment provides them — no host, no bridge.
 */
export function containerStreamsOver(): DockerContainerStreamsShape {
    const stream = <A>(
        select: (
            access: DockerContainerAccessShape
        ) => Effect.Effect<
            Stream.Stream<A, unknown, ContainerAccessServices>,
            unknown,
            ContainerAccessServices
        >
    ): Stream.Stream<
        A,
        unknown,
        ContainerAccessServices | DockerContainerAccess
    > =>
        // The result's `R` honestly includes `DockerContainerAccess`: the access is resolved
        // per subscription, so the stream needs it when it RUNS. Naming it here is what lets
        // the procedure provide it, instead of a cast hiding the requirement.
        Stream.unwrap(Effect.flatMap(DockerContainerAccess, select))

    return {
        streamContainerLogs: (input) =>
            stream((access) => access.streamLogs(input)),
        streamContainerProcesses: (input) =>
            stream((access) => access.streamProcesses(input)),
        streamContainerProcessLogs: (input) =>
            stream((access) => access.streamProcessLogs(input)),
        streamContainerTerminalSession: (input) =>
            stream((access) => access.streamTerminal(input)),
    }
}
