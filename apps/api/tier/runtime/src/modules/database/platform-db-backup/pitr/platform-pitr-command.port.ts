import { Cause, Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { CreateContainerOptions } from '@deployer/docker'

import type { PlatformPitrCommandResult } from './platform-pitr.rules'

export type PlatformPitrMount = {
    readonly source: string
    readonly target: string
    readonly readOnly?: boolean
}

export type PlatformPitrOneShotCommand = {
    readonly image: string
    readonly argv: readonly string[]
    readonly env?: readonly string[]
    readonly labels?: Readonly<Record<string, string>>
    readonly mounts?: readonly PlatformPitrMount[]
    readonly networkMode?: string
    readonly namePrefix?: string
}

/**
 * The command adapter: runs one-shot containers (archive scan, extract) and
 * `exec`s verification queries inside the recovery container. Every failure is
 * returned as exitCode 1 with a bounded message; it never fabricates exitCode 0.
 */
export type PlatformPitrCommandShape = {
    readonly run: (
        input: PlatformPitrOneShotCommand
    ) => Effect.Effect<PlatformPitrCommandResult, never, DockerEngine>
    readonly exec: (
        containerId: string,
        argv: readonly string[]
    ) => Effect.Effect<PlatformPitrCommandResult, never, DockerEngine>
}

function errorMessage(cause: unknown): string {
    const squashed = Cause.squash(cause as Cause.Cause<unknown>)
    const text =
        squashed instanceof Error
            ? squashed.message
            : typeof squashed === 'string'
              ? squashed
              : String(squashed)
    const trimmed = text.trim()
    if (trimmed === '') return 'the command failed without output'
    return trimmed.length > 800 ? `…${trimmed.slice(-800)}` : trimmed
}

export class PlatformPitrCommandPort extends Context.Service<
    PlatformPitrCommandPort,
    PlatformPitrCommandShape
>()('runtime/PlatformPitrCommandPort') {
    static readonly live = class PlatformPitrCommandImpl implements PlatformPitrCommandShape {
        run(
            input: PlatformPitrOneShotCommand
        ): Effect.Effect<PlatformPitrCommandResult, never, DockerEngine> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const mounts = (input.mounts ?? []).map((mount) => ({
                    Type: 'volume' as const,
                    Source: mount.source,
                    Target: mount.target,
                    ReadOnly: mount.readOnly === true,
                }))
                const options: CreateContainerOptions = {
                    Image: input.image,
                    name: `deployer-platform-pitr-${input.namePrefix ?? 'cmd'}-${Date.now().toString(36)}`,
                    Cmd: [...input.argv],
                    Labels: {
                        'deployer.command': 'platform-pitr',
                        ...(input.labels ?? {}),
                    },
                    ...(input.env === undefined ? {} : { Env: [...input.env] }),
                    HostConfig: {
                        AutoRemove: false,
                        NetworkMode: input.networkMode ?? 'none',
                        Mounts: mounts,
                    },
                    Tty: false,
                }
                const created = yield* docker.containers
                    .create(options)
                    .pipe(Effect.result)
                if (created._tag === 'Failure') {
                    return {
                        exitCode: 1,
                        output: `docker create failed: ${errorMessage(created.failure)}`,
                    }
                }
                const id = created.success.id
                return yield* Effect.gen(function* () {
                    yield* docker.containers.start(id)
                    const exitCode = yield* docker.containers.wait(id)
                    const output = yield* docker.logs
                        .read(id, { stdout: true, stderr: true })
                        .pipe(Effect.catch(() => Effect.succeed('')))
                    return { exitCode, output }
                }).pipe(
                    Effect.ensuring(
                        docker.containers.remove(id).pipe(Effect.ignore)
                    )
                )
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.succeed({
                        exitCode: 1,
                        output: errorMessage(cause),
                    })
                )
            )
        }

        exec(
            containerId: string,
            argv: readonly string[]
        ): Effect.Effect<PlatformPitrCommandResult, never, DockerEngine> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                return yield* docker.exec.capture(containerId, [...argv])
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.succeed({
                        exitCode: 1,
                        output: errorMessage(cause),
                    })
                )
            )
        }
    }
}
