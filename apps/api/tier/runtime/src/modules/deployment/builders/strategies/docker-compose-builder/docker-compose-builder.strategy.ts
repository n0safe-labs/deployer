import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'
import { parse, stringify } from 'yaml'

import type { DockerEngineShape } from '@deployer/docker'

import { attempt } from '@deployer/shared/core/utils/effects'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { builderUnavailable } from '../../builder-unavailable.error'

import { findExecutableOnPath } from '../toolchain/toolchain'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
} from '../../base/builder-strategy.interface'

/** The CLI `engine.build.compose` spawns on this host; there is no remote compose build. */
export const DOCKER_COMPOSE_CLI = 'docker'
export const DOCKER_COMPOSE_INSTALL_HINT =
    'install the Docker CLI with the compose plugin on this node (the compose builder runs `docker compose build` locally)'

/** Compose files Docker itself accepts, in Docker's own precedence order. */
const COMPOSE_CANDIDATES = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
] as const

/** The file the sealed artifact is written to when the service names no compose file. */
const SEALED_CANDIDATE = 'docker-compose.yml'

/**
 * What sealing a compose file for the runtime produced.
 *
 * `text` is the file the compose runner will read. `built` counts the services whose `build:`
 * block became the tag `docker compose build` produced; `convertedBindMounts` counts the host
 * paths that became named volumes, because a swarm task cannot be pinned to one host's path.
 */
export interface SealedComposeArtifact {
    readonly text: string
    readonly services: number
    readonly built: number
    readonly convertedBindMounts: number
}

type ComposeDocument = Record<string, unknown>

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** A compose service name as Docker uses it in a built image tag: `<project>-<service>`. */
function imageServiceName(name: string): string {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, '-')
        .replace(/^-+|-+$/g, '')
}

/** A stable, DNS-safe name for a volume the sealed file creates for a bind mount. */
function sealedVolumeName(service: string, target: string): string {
    const slug = `${service}-${target}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    return `deployer-${slug || 'mount'}`
}

function isBindSource(source: string): boolean {
    return (
        source.startsWith('/') ||
        source.startsWith('./') ||
        source.startsWith('../') ||
        source.startsWith('~')
    )
}

function splitShortVolume(entry: string): {
    source: string
    target: string
    mode: string
} {
    const parts = entry.split(':')
    if (parts.length === 1)
        return { source: '', target: parts[0] ?? '', mode: '' }
    return {
        source: parts[0] ?? '',
        target: parts[1] ?? '',
        mode: parts.slice(2).join(':'),
    }
}

function withMode(source: string, target: string, mode: string): string {
    return mode === '' ? `${source}:${target}` : `${source}:${target}:${mode}`
}

/**
 * Turn a checked-out compose file into the artifact the runtime executes.
 *
 * `docker compose build` has already run, so every `build:` service has an image tagged
 * `<project>-<service>`. The sealed file pins that tag, drops the build block (a swarm task cannot
 * build), removes `container_name` (one task, many nodes), and rewrites bind mounts as named
 * volumes — the one compose construct the swarm realizer rejects. Everything else the file says
 * (ports, environment, health checks, depends_on, profiles, labels) is carried through.
 */
export function sealComposeRuntimeArtifact(input: {
    readonly source: string
    readonly projectName: string
    readonly deploymentId: string
    readonly serviceId: string
}): SealedComposeArtifact {
    const parsed: unknown = parse(input.source)
    if (!isRecord(parsed) || !isRecord(parsed.services))
        throw new Error('the file has no services: section')
    const root: ComposeDocument = { ...parsed }
    const services: Record<string, unknown> = { ...parsed.services }
    const declaredVolumes = isRecord(root.volumes) ? { ...root.volumes } : {}
    let built = 0
    let convertedBindMounts = 0

    for (const [name, raw] of Object.entries(services)) {
        if (!isRecord(raw)) continue
        const service: ComposeDocument = { ...raw }
        if (service.build !== undefined) {
            const declared =
                typeof service.image === 'string' && service.image.trim() !== ''
                    ? service.image.trim()
                    : `${input.projectName}-${imageServiceName(name)}`
            service.image = declared
            delete service.build
            built += 1
        }
        // A swarm service has many tasks; a fixed container name can exist only once.
        delete service.container_name

        if (Array.isArray(service.volumes)) {
            const mounts: unknown[] = []
            for (const mount of service.volumes) {
                if (typeof mount === 'string') {
                    const { source, target, mode } = splitShortVolume(mount)
                    if (
                        source === '' ||
                        !isBindSource(source) ||
                        target === ''
                    ) {
                        mounts.push(mount)
                        continue
                    }
                    const volume = sealedVolumeName(name, target)
                    declaredVolumes[volume] = declaredVolumes[volume] ?? {}
                    mounts.push(withMode(volume, target, mode))
                    convertedBindMounts += 1
                    continue
                }
                if (!isRecord(mount)) {
                    mounts.push(mount)
                    continue
                }
                const source =
                    typeof mount.source === 'string' ? mount.source : ''
                const target =
                    typeof mount.target === 'string' ? mount.target : ''
                if (
                    mount.type !== 'bind' &&
                    !(mount.type === undefined && isBindSource(source))
                ) {
                    mounts.push(mount)
                    continue
                }
                if (target === '') {
                    mounts.push(mount)
                    continue
                }
                const volume = sealedVolumeName(name, target)
                declaredVolumes[volume] = declaredVolumes[volume] ?? {}
                mounts.push({
                    type: 'volume',
                    source: volume,
                    target,
                    ...(mount.read_only === true ? { read_only: true } : {}),
                })
                convertedBindMounts += 1
            }
            service.volumes = mounts
        }

        const labels = isRecord(service.labels)
            ? { ...service.labels }
            : Array.isArray(service.labels)
              ? Object.fromEntries(
                    service.labels
                        .filter(
                            (entry): entry is string =>
                                typeof entry === 'string'
                        )
                        .map((entry) => {
                            const at = entry.indexOf('=')
                            return at < 0
                                ? [entry, '']
                                : [entry.slice(0, at), entry.slice(at + 1)]
                        })
                )
              : {}
        service.labels = {
            ...labels,
            'deployer.managed': 'true',
            'deployer.managed_by': 'compose_builder',
            'deployer.deployment_id': input.deploymentId,
            'deployer.service_id': input.serviceId,
        }
        services[name] = service
    }

    root.services = services
    if (Object.keys(declaredVolumes).length > 0) root.volumes = declaredVolumes
    const header =
        `# Sealed by Deployer for deployment ${input.deploymentId}.\n` +
        `# Built images are pinned; bind mounts became named volumes.\n`
    return {
        text: `${header}${stringify(root, { lineWidth: 0 })}`,
        services: Object.keys(services).length,
        built,
        convertedBindMounts,
    }
}

/**
 * `docker_compose` — build every image the compose file declares, then seal the file for the
 * runtime.
 *
 * Building is `docker compose build` against this host's daemon (there is no remote compose
 * build). The result of a build is not one image, so the artifact is the SEALED COMPOSE FILE:
 * every built service pinned to the tag compose produced, bind mounts rewritten as named
 * volumes, platform labels added. The compose runtime runner then reads that file from the same
 * checkout, realizes the stack through `SwarmComposeRealizer` (or plain containers on an engine
 * without swarm), and wires the services on the platform overlay.
 *
 * The sealed file is written over the path the runner will read: the service's configured
 * compose file when it names one, otherwise `docker-compose.yml` in the context root, which is
 * Docker's first candidate. The checkout is a per-deployment copy, so this does not touch the
 * repository.
 */
export class DockerComposeBuilderStrategy implements BuilderStrategy {
    readonly builderType = 'docker_compose'

    /**
     * The engine builds through the local `docker compose` CLI (see the class
     * doc above), so availability is a PATH probe for that CLI — injected so a
     * spec with a mock engine never depends on a real docker binary.
     */
    constructor(
        private readonly engine: DockerEngineShape,
        private readonly dockerCliAvailable: () => boolean = () =>
            findExecutableOnPath(DOCKER_COMPOSE_CLI) !== null
    ) {}

    isAvailable(): boolean {
        return this.dockerCliAvailable()
    }

    unavailableReason(): string {
        return `'docker_compose' is not available on this node: the docker CLI is not installed or not on PATH — ${DOCKER_COMPOSE_INSTALL_HINT}`
    }

    toolName(): string {
        return 'docker compose'
    }

    installHint(): string {
        return DOCKER_COMPOSE_INSTALL_HINT
    }

    build(
        context: BuilderStrategyContext
    ): ReturnType<BuilderStrategy['build']> {
        return Effect.gen({ self: this }, function* () {
            if (context.dockerfileName !== null) {
                return yield* new RuntimeInvalid({
                    reason: "Custom build/run commands cannot be combined with builder 'docker_compose' — the compose file already declares how each service is built",
                })
            }

            // The compose file declares its own build args, platform and stages per
            // service, and `engine.build.compose` carries none of ours; accepting
            // them here would drop them silently. Refuse each with its reason.
            // (The artifact builder's gate refuses these earlier on the deploy
            // path; this keeps a direct strategy call honest too.)
            if (Object.keys(context.buildSecrets ?? {}).length > 0) {
                return yield* new RuntimeInvalid({
                    reason: `build secrets are only supported by the dockerfile builder and the generated custom-command Dockerfile, not by 'docker_compose': the compose file declares how each service is built and has no secret mount to hand them to`,
                })
            }
            if (Object.keys(context.buildArgs ?? {}).length > 0) {
                return yield* new RuntimeInvalid({
                    reason: `build args are only supported by the dockerfile builder and the generated custom-command Dockerfile, not by 'docker_compose': declare them under each service's build.args in the compose file, where the compose CLI reads them`,
                })
            }
            if (context.platform !== undefined && context.platform !== '') {
                return yield* new RuntimeInvalid({
                    reason:
                        `platform '${context.platform}' cannot be honoured by builder 'docker_compose': the compose builder runs the local docker CLI against the file as-is. Declare ` +
                        '`platform:` per service in the compose file, or use a builder that accepts --platform',
                })
            }
            if (
                context.targetStage !== undefined &&
                context.targetStage !== ''
            ) {
                return yield* new RuntimeInvalid({
                    reason: `target stage '${context.targetStage}' cannot be honoured by builder 'docker_compose': compose has no single image or stage to target. Declare the stage under each service's build.target in the compose file, or use the dockerfile builder`,
                })
            }
            if (!this.dockerCliAvailable()) {
                return yield* builderUnavailable({
                    builderType: this.builderType,
                    tool: 'docker compose',
                    installHint: DOCKER_COMPOSE_INSTALL_HINT,
                    reason: this.unavailableReason(),
                })
            }

            const configured = (context.composeFile ?? '').trim()
            if (configured !== '') {
                const normalized = path.posix.normalize(
                    configured.replace(/\\/g, '/')
                )
                if (
                    normalized.startsWith('/') ||
                    normalized === '..' ||
                    normalized.startsWith('../')
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `Compose file '${configured}' must be a relative path inside the repository`,
                    })
                }
            }
            const composeFile =
                configured !== ''
                    ? configured
                    : COMPOSE_CANDIDATES.find((candidate) =>
                          existsSync(
                              path.join(context.buildContextPath, candidate)
                          )
                      )
            if (composeFile === undefined) {
                return yield* new RuntimeInvalid({
                    reason: "Builder 'docker_compose' requires a compose file in the source context",
                })
            }
            if (!existsSync(path.join(context.buildContextPath, composeFile))) {
                return yield* new RuntimeInvalid({
                    reason: `Compose file '${composeFile}' was not found in the source context`,
                })
            }

            // FEAT-044: compose builds are deliberately LOCAL. `docker compose build`
            // runs a CLI on this host against this host's daemon; there is no
            // remote-compose implementation, so the build server is not used and
            // `context.engine` is never passed to this strategy.
            yield* this.engine.build.compose(context.buildContextPath, {
                composeFileName: composeFile,
                projectName: `deployer-${context.deploymentId.slice(0, 12)}`,
                ...(context.composeProfiles === undefined ||
                context.composeProfiles.length === 0
                    ? {}
                    : { profiles: [...context.composeProfiles] }),
            })

            // The build produced images, not a runnable stack. Seal the file the runtime will
            // read so a multi-service project starts every service it declares, from the image
            // this build made, and only the constructs swarm can execute.
            const source = yield* attempt(() =>
                readFile(
                    path.join(context.buildContextPath, composeFile),
                    'utf8'
                )
            ).pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeInvalid({
                            reason: `Compose file '${composeFile}' could not be read for the runtime artifact: ${cause instanceof Error ? cause.message : String(cause)}`,
                        })
                )
            )
            const sealed = yield* Effect.try({
                try: () =>
                    sealComposeRuntimeArtifact({
                        source,
                        projectName: `deployer-${context.deploymentId.slice(0, 12)}`,
                        deploymentId: context.deploymentId,
                        serviceId: context.serviceId,
                    }),
                catch: (cause) =>
                    new RuntimeInvalid({
                        reason: `Compose file '${composeFile}' could not be sealed for the runtime: ${cause instanceof Error ? cause.message : String(cause)}`,
                    }),
            })
            const sealedPath =
                configured !== '' ? composeFile : SEALED_CANDIDATE
            yield* attempt(() =>
                writeFile(
                    path.join(context.buildContextPath, sealedPath),
                    sealed.text,
                    'utf8'
                )
            ).pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeInvalid({
                            reason: `The sealed compose artifact could not be written to '${sealedPath}': ${cause instanceof Error ? cause.message : String(cause)}`,
                        })
                )
            )
            yield* Effect.logInfo(
                `Sealed compose runtime artifact at '${sealedPath}': ${String(sealed.services)} service(s), ${String(sealed.built)} built, ${String(sealed.convertedBindMounts)} bind mount(s) converted`
            )
            context.onProgressLine?.(
                `Sealed ${String(sealed.services)} compose service(s) into ${sealedPath}`
            )

            return { image: null }
        })
    }
}
