import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import * as path from 'node:path'

import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    DockerNotFound,
    DockerUnavailable,
    type DockerError,
} from '../../../errors/errors'
import { engineCall } from '../../call'

import { followProgress } from '../progress'

import type Docker from 'dockerode'

export type BuildImageOptions = {
    /** Default `Dockerfile`. */
    readonly dockerfileName?: string
    /**
     * Build-time variables (`ARG`). They are visible in the image history by design, so a secret
     * must never travel here — use `secrets` instead.
     */
    readonly buildArgs?: Record<string, string>
    /** Target platform (`os/arch[/variant]`), forwarded to the daemon's `platform`. */
    readonly platform?: string
    /** Dockerfile stage to build, forwarded to the daemon's `target`. */
    readonly target?: string
    /**
     * BuildKit secrets, name → value, consumed by `RUN --mount=type=secret,id=<name>`. They are
     * sent as the Engine's `secrets` parameter (which is what `docker build --secret` does), so a
     * value never becomes a layer, a build arg or a progress line. Presence of a secret switches
     * the request to the BuildKit builder (`version=2`).
     */
    readonly secrets?: Readonly<Record<string, string>>
    readonly onProgressLine?: (line: string) => void
    /**
     * Credentials for the build's base-image pulls, sent as the engine's `X-Registry-Config`. A
     * private `FROM` cannot be fetched anonymously, and the engine resolves each one by host.
     */
    readonly registryConfig?: Docker.RegistryConfig
    /**
     * Images whose layers seed the build cache, in priority order (the Engine API's `cachefrom`).
     * Reusing the service's previous image tag is what makes a redeploy of a small change rebuild
     * only the changed layers instead of all of them.
     *
     * A BuildKit exporter descriptor also fits here (`type=registry,ref=…`), which is how a cache
     * written by another node or by an earlier run of a pruned image is imported.
     */
    readonly cacheFrom?: readonly string[]
    /**
     * BuildKit cache export targets (the Engine API's `cacheto`), e.g.
     * `type=registry,ref=registry.example/deployer/<service>:buildcache-main,mode=max`.
     *
     * Without one the cache lives only in this daemon's local store: a new node rebuilds every
     * layer, and pruning the image throws the cache away with it.
     */
    readonly cacheTo?: readonly string[]
}

export type BuildComposeOptions = {
    /** Default `docker-compose.yml`. */
    readonly composeFileName?: string
    /** Default `deployer-<timestamp>`. */
    readonly projectName?: string
    readonly serviceNames?: string[]
    /** Compose profiles to activate for services that declare them. */
    readonly profiles?: readonly string[]
}

export type BuildShape = {
    /**
     * Builds an image from the Dockerfile in `sourcePath`. A missing Dockerfile is a
     * `DockerNotFound`: building from a guessed one would produce an image that is not what was meant.
     */
    readonly image: (
        sourcePath: string,
        imageTag: string,
        options?: BuildImageOptions
    ) => Effect.Effect<void, DockerError>
    /** Runs `docker compose build` in `sourcePath` through the docker CLI. */
    readonly compose: (
        sourcePath: string,
        options?: BuildComposeOptions
    ) => Effect.Effect<{ projectName: string; services: string[] }, DockerError>
}

const exists = (file: string) =>
    access(file).then(
        () => true,
        () => false
    )

/**
 * The Engine's `secrets` parameter: a JSON map of secret id → base64 content, matching the
 * daemon's `map[string][]byte`. `null` when there is nothing to mount.
 */
export function encodeBuildSecrets(
    secrets: Readonly<Record<string, string>> | undefined
): string | null {
    if (!secrets) return null
    const entries = Object.entries(secrets)
    if (entries.length === 0) return null
    return JSON.stringify(
        Object.fromEntries(
            entries.map(([id, value]) => [
                id,
                Buffer.from(value, 'utf8').toString('base64'),
            ])
        )
    )
}

/** `secrets` is a real Engine API field that dockerode forwards verbatim; its typings predate it. */
type EngineBuildOptions = Docker.ImageBuildOptions & {
    readonly secrets?: string
}

/** Runs the docker CLI without a shell; resolves with its stderr, rejects when it exits non-zero. */
function runDockerCli(
    args: string[],
    cwd: string,
    signal: AbortSignal
): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = spawn('docker', args, {
            cwd,
            stdio: ['ignore', 'ignore', 'pipe'],
            signal,
        })
        let stderr = ''
        child.stderr.on(
            'data',
            (chunk: Buffer) => (stderr += chunk.toString('utf8'))
        )
        child.on('error', reject)
        child.on('close', (code) => {
            if (code === 0) resolve()
            else
                reject(
                    new Error(
                        `docker compose failed (${args.join(' ')}): ${stderr.trim() || `exited with code ${String(code)}`}`
                    )
                )
        })
    })
}

/**
 * The one implementation of `BuildShape`.
 *
 * Declared at module scope rather than as a class expression on the service: declaration emit
 * cannot describe the private members of an anonymous exported class (TS4094).
 */
class BuildImpl implements BuildShape {
    constructor(private readonly client: Docker) {}

    image(
        sourcePath: string,
        imageTag: string,
        options: BuildImageOptions = {}
    ): Effect.Effect<void, DockerError> {
        const client = this.client
        return Effect.fn('DockerBuild.image')(function* () {
            yield* Effect.logInfo(
                `Building image ${imageTag} from ${sourcePath}`
            )
            const dockerfileName = options.dockerfileName ?? 'Dockerfile'
            const dockerfilePath = path.join(sourcePath, dockerfileName)
            if (!(yield* Effect.promise(() => exists(dockerfilePath)))) {
                return yield* Effect.fail(
                    new DockerNotFound({
                        resource: `Dockerfile at ${dockerfilePath} (context=${sourcePath}, dockerfile=${dockerfileName})`,
                    })
                )
            }
            yield* engineCall(`build image ${imageTag}`, async (signal) => {
                const secrets = encodeBuildSecrets(options.secrets)
                const engineOptions: EngineBuildOptions = {
                    t: imageTag,
                    dockerfile: dockerfileName,
                    ...(options.buildArgs
                        ? { buildargs: options.buildArgs }
                        : {}),
                    ...(options.platform ? { platform: options.platform } : {}),
                    ...(options.target ? { target: options.target } : {}),
                    ...(options.cacheFrom && options.cacheFrom.length > 0
                        ? { cachefrom: JSON.stringify(options.cacheFrom) }
                        : {}),
                    // Registry-backed cache: a peer node (or a pruned local image) seeds the next
                    // build from the exporter, so the cache is not tied to this daemon's disk.
                    ...(options.cacheTo && options.cacheTo.length > 0
                        ? { cacheto: JSON.stringify(options.cacheTo) }
                        : {}),
                    ...(options.registryConfig &&
                    Object.keys(options.registryConfig).length > 0
                        ? { registryconfig: options.registryConfig }
                        : {}),
                    // Secret mounts need BuildKit, so the builder version is stated only when
                    // one is used: every other build keeps the engine's default.
                    ...(secrets !== null
                        ? { secrets, version: '2' as const }
                        : {}),
                    abortSignal: signal,
                }
                const stream = await client.buildImage(
                    { context: sourcePath, src: ['.'] },
                    engineOptions
                )
                await followProgress(client, stream, options.onProgressLine)
            })
            // A classic-builder cache failure arrives as a plain `error: …` stream line, not as an
            // event with `error`, so `followProgress` cannot tell it apart from build output (a RUN
            // that prints `error:` is legitimate). The tag is therefore the only honest evidence:
            // no image under it means the build produced nothing, however calm the stream was.
            yield* engineCall(
                `verify built image ${imageTag}`,
                async () => client.getImage(imageTag).inspect(),
                `image ${imageTag} after its build completed`
            )
            yield* Effect.logInfo(`Image ${imageTag} built successfully`)
        })()
    }

    compose(
        sourcePath: string,
        options: BuildComposeOptions = {}
    ): Effect.Effect<{ projectName: string; services: string[] }, DockerError> {
        return Effect.fn('DockerBuild.compose')(function* () {
            const composeFilePath = path.join(
                sourcePath,
                options.composeFileName ?? 'docker-compose.yml'
            )
            if (!(yield* Effect.promise(() => exists(composeFilePath)))) {
                return yield* Effect.fail(
                    new DockerNotFound({
                        resource: `Docker compose file at ${composeFilePath}`,
                    })
                )
            }
            const projectName =
                options.projectName ?? `deployer-${String(Date.now())}`
            const args = [
                'compose',
                '-f',
                composeFilePath,
                '-p',
                projectName,
                ...(options.profiles ?? []).flatMap((profile) => [
                    '--profile',
                    profile,
                ]),
                'build',
                ...(options.serviceNames ?? []),
            ]
            yield* fromAbortable(
                (signal) => runDockerCli(args, sourcePath, signal),
                (cause) =>
                    new DockerUnavailable({
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : String(cause),
                        cause,
                    })
            )
            return { projectName, services: options.serviceNames ?? [] }
        })()
    }
}

/** Image and compose builds, as an Effect service. */
export class Build extends Context.Service<Build, BuildShape>()(
    'docker/Build'
) {
    /** The implementation: it owns every member body and takes the engine client. */
    static readonly live = BuildImpl
}
