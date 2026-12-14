import { Context, Effect } from 'effect'

import {
    ReleaseResolver,
    type ReleaseResolution,
    type ReleaseError,
} from '@deployer/release'

import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { CliError, exitCodeFor } from '../../runtime/output-errors/errors'
import { CLI_PROTOCOL_VERSION, CLI_VERSION } from '../../runtime/version'

export type ResolveReleaseInput = {
    readonly version?: string
    readonly imageSource?: 'registry' | 'local-build'
}

export type ReleaseServiceShape = {
    /**
     * Resolve the release the active mode should run. Production fails closed
     * when no signed manifest is configured; local synthesizes the same image
     * keys from locally built production images.
     */
    readonly resolve: (
        input?: ResolveReleaseInput
    ) => Effect.Effect<ReleaseResolution, CliError, DeploymentMode>
}

function messageOf(error: ReleaseError): string {
    const publicMessage = (error as { publicMessage?: unknown }).publicMessage
    if (typeof publicMessage === 'function') {
        const message = (publicMessage as () => unknown)()
        if (typeof message === 'string') return message
    }
    return error.message
}

class ReleaseServiceImpl implements ReleaseServiceShape {
    resolve(
        input: ResolveReleaseInput = {}
    ): ReturnType<ReleaseServiceShape['resolve']> {
        return Effect.gen(function* () {
            const mode = yield* DeploymentMode
            const resolver = new ReleaseResolver.live({
                environment: mode.environment,
                imageSource: input.imageSource ?? mode.imageSource,
                ...(mode.release.manifestUrl === undefined
                    ? {}
                    : { manifestUrl: mode.release.manifestUrl }),
                ...(mode.release.publicKey === undefined
                    ? {}
                    : { publicKey: mode.release.publicKey }),
                allowLocalBuild: mode.release.allowLocalBuild,
                allowTagDeploy: mode.release.allowTagDeploy,
                ...(mode.release.version === undefined
                    ? {}
                    : { localVersion: mode.release.version }),
                localCheckoutPath: process.cwd(),
                protocolVersion: CLI_PROTOCOL_VERSION,
            })

            return yield* resolver
                .resolve({
                    ...(input.version === undefined
                        ? {}
                        : {
                              releaseVersion: input.version,
                          }),
                    ...(mode.release.channel === undefined
                        ? {}
                        : { channel: mode.release.channel }),
                    cliVersion: CLI_VERSION,
                })
                .pipe(
                    Effect.mapError(
                        (error) =>
                            new CliError({
                                code: error._tag
                                    .replace(/([a-z])([A-Z])/g, '$1_$2')
                                    .toUpperCase(),
                                exitCode: exitCodeFor(error),
                                reason: messageOf(error),
                                cause: error,
                            })
                    )
                )
        }).pipe(Effect.withSpan('cli.release.resolve'))
    }
}

export class ReleaseService extends Context.Service<
    ReleaseService,
    ReleaseServiceShape
>()('cli/ReleaseService') {
    static readonly live = ReleaseServiceImpl
}
