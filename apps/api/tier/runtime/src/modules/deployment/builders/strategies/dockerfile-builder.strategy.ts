import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
} from '../base/builder-strategy.interface'

/**
 * `dockerfile` — build one image from the context's Dockerfile.
 *
 * This is the only builder that was genuinely working before the registry existed;
 * the behaviour is moved here verbatim so the refactor changes no defaults.
 *
 * Always available: it needs only the Docker engine, which the API requires —
 * and the engine may be a remote daemon, so no local binary is probed.
 *
 * Platform/target are forwarded to the engine (`BuildImageOptions.platform` /
 * `target`, C05 snippet 5), so asking for either builds that platform/stage
 * instead of silently building the host/final one.
 *
 * The engine is a constructor argument, not a tag to yield: the module assembles the strategy array once at
 * boot and no Effect context owns the engine.
 */
export class DockerfileBuilderStrategy implements BuilderStrategy {
    readonly builderType = 'dockerfile'

    constructor(private readonly engine: DockerEngineShape) {}

    isAvailable(): boolean {
        return true
    }

    unavailableReason(): string {
        return ''
    }

    build(
        context: BuilderStrategyContext
    ): ReturnType<BuilderStrategy['build']> {
        return Effect.gen({ self: this }, function* () {
            // FEAT-044: the selector passes the remote engine for a remote build; the
            // constructor engine remains the local/default path.
            const engine = context.engine ?? this.engine
            return yield* engine.build
                .image(context.buildContextPath, context.imageTag, {
                    ...(context.dockerfileName !== null
                        ? { dockerfileName: context.dockerfileName }
                        : {}),
                    ...(context.onProgressLine
                        ? { onProgressLine: context.onProgressLine }
                        : {}),
                    ...(context.cacheFrom && context.cacheFrom.length > 0
                        ? { cacheFrom: context.cacheFrom }
                        : {}),
                    ...(context.cacheTo && context.cacheTo.length > 0
                        ? { cacheTo: context.cacheTo }
                        : {}),
                    ...(context.registryConfig &&
                    Object.keys(context.registryConfig).length > 0
                        ? { registryConfig: context.registryConfig }
                        : {}),
                    ...(context.buildArgs
                        ? { buildArgs: context.buildArgs }
                        : {}),
                    ...(context.platform ? { platform: context.platform } : {}),
                    ...(context.targetStage
                        ? { target: context.targetStage }
                        : {}),
                    ...(context.buildSecrets
                        ? { secrets: context.buildSecrets }
                        : {}),
                })
                .pipe(Effect.as({ image: context.imageTag }))
        })
    }
}
