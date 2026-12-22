import { Context, Duration, Effect } from 'effect'

import {
    DockerEngine,
    imageRegistryHost,
    sameRegistryHost,
    type RegistryCredential,
} from '@deployer/docker'
import type { BuildCapabilities } from '@deployer/runtime-contracts/modules/builds'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { BuildServerConfigStore } from '../../build-servers/build-server.store'
import { BuilderRegistry } from '../../deployment/builders/builder-registry/builder-registry.service'
import {
    probeSbomTool,
    type SbomToolProbe,
} from '../../deployment/builders/image-supply-chain/image-supply-chain'
import { registryPushConfig } from '../../deployment/builders/registry-config'
import { RegistryCredentials } from '../../runners/registry-credentials.service'
import { sbomManualCommand } from '../build-provenance'

/** The binary/mechanism each registered builder kind needs on this node. */
const BUILDER_TOOLS: Readonly<Record<string, string | null>> = {
    dockerfile: 'docker',
    docker_compose: 'docker compose',
    static: 'docker',
    nixpacks: 'nixpacks',
    railpack: 'railpack',
    buildpack: 'pack',
    external: null,
}

export function builderToolOf(builderType: string): string | null {
    return BUILDER_TOOLS[builderType.toLowerCase()] ?? null
}

export type BuildCapabilitiesServiceShape = {
    /**
     * The honest capability probe: what this node can build, generate an SBOM
     * for and attest right now, plus which registry/build server is configured.
     * Nothing here is invented; an unavailable tool carries its reason.
     */
    readonly probe: () => Effect.Effect<
        BuildCapabilities,
        never,
        | BuilderRegistry
        | RegistryCredentials
        | BuildServerConfigStore
        | DockerEngine
        | RuntimeDb
        | RuntimeDatabasePort
    >
}

/**
 * C05 — the node capability probe behind `builds.capabilities`.
 *
 * A class (not a bare function) because the probe owns two injectable seams:
 * the syft probe and the clock. The module wires the defaults; a spec passes
 * its own, so no test installs syft or reaches a daemon.
 */
export class BuildCapabilitiesService extends Context.Service<
    BuildCapabilitiesService,
    BuildCapabilitiesServiceShape
>()('runtime/BuildCapabilitiesService') {
    static readonly live = class BuildCapabilitiesServiceImpl implements BuildCapabilitiesServiceShape {
        constructor(
            private readonly probeSbom: () => Promise<SbomToolProbe> = () =>
                probeSbomTool(),
            private readonly now: () => Date = () => new Date()
        ) {}

        probe(): ReturnType<BuildCapabilitiesServiceShape['probe']> {
            return Effect.gen({ self: this }, function* () {
                const registry = yield* BuilderRegistry
                const builders = yield* registry.supportedBuilders()
                const sbom = yield* Effect.promise(() => this.probeSbom())
                const credentials = yield* RegistryCredentials
                const credentialList: readonly RegistryCredential[] =
                    yield* credentials
                        .list()
                        .pipe(Effect.catchCause(() => Effect.succeed([])))
                const store = yield* BuildServerConfigStore
                const stored = yield* store.readStored()
                const engine = yield* DockerEngine
                const daemonReachable = yield* engine.info().pipe(
                    Effect.timeout(Duration.seconds(3)),
                    Effect.as(true),
                    Effect.catchCause(() => Effect.succeed(false))
                )

                const push = registryPushConfig()
                const pushHost =
                    push === null ? null : imageRegistryHost(push.prefix)
                const platformCredential =
                    pushHost !== null &&
                    credentialList.some((credential) =>
                        sameRegistryHost(credential.host, pushHost)
                    )

                return {
                    builders: builders.map((builder) => ({
                        kind: builder.builderType,
                        available: builder.available,
                        tool: builderToolOf(builder.builderType),
                        reason: builder.reason,
                    })),
                    sbom: {
                        available: sbom.available,
                        tool: sbom.tool,
                        reason: sbom.reason,
                        manualCommand: sbomManualCommand('<image>'),
                    },
                    provenance: daemonReachable
                        ? {
                              mode: 'statement' as const,
                              reason: 'Builds run through the Docker Engine API, not `buildx build`, so this node stores an unsigned in-toto statement naming the image, digest, builder, source ref and build-arg keys. Sign it with cosign to make it verifiable.',
                          }
                        : {
                              mode: 'unavailable' as const,
                              reason: 'The Docker daemon did not answer an info probe, so no image can be inspected for provenance',
                          },
                    registry: {
                        configured: push !== null,
                        host: pushHost,
                        credentialSource: platformCredential
                            ? 'platform'
                            : 'none',
                    },
                    buildServer:
                        stored.state === 'ready'
                            ? {
                                  enabled: stored.stored.enabled,
                                  name: stored.stored.name,
                                  label: stored.stored.label,
                                  concurrency: stored.stored.concurrency,
                                  fallbackPolicy: stored.stored.fallbackPolicy,
                              }
                            : {
                                  enabled: false,
                                  name: null,
                                  label: null,
                                  concurrency: null,
                                  fallbackPolicy: null,
                              },
                    generatedAt: this.now().toISOString(),
                }
            })
        }
    }
}
