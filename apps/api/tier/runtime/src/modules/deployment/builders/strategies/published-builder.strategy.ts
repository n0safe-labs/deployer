import { Effect } from 'effect'

import { createImageCacheTag } from '../deployment-artifact-builder/deployment-artifact-builder.service'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
    BuilderStrategyFailure,
} from '../base/builder-strategy.interface'
import type { RegistryPublisher } from '../registry-publisher/registry-publisher'

/**
 * `PublishedBuilderStrategy` — the artifact's last mile: build, seed the cache,
 * push, record the digest.
 *
 * It is a DECORATOR over every real builder, so the pipeline stage exists once
 * instead of being copied into each strategy, and the digest migration to the
 * swarm runner is uniform: whatever `image` a strategy produced is replaced by
 * its digest-pinned reference before the deployment row sees it.
 *
 * `image === null` (a compose project) is passed through untouched: there is no
 * single image to push.
 */
export class PublishedBuilderStrategy implements BuilderStrategy {
    constructor(
        private readonly inner: BuilderStrategy,
        private readonly publisher: RegistryPublisher
    ) {}

    get builderType(): string {
        return this.inner.builderType
    }

    isAvailable(): boolean {
        return this.inner.isAvailable()
    }

    unavailableReason(): string {
        return this.inner.unavailableReason()
    }

    build(
        context: BuilderStrategyContext
    ): Effect.Effect<{ image: string | null }, BuilderStrategyFailure> {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.inner.build(context)
            if (result.image === null) {
                return result
            }
            const image = yield* this.publisher.publish({
                deploymentId: context.deploymentId,
                serviceId: context.serviceId,
                image: result.image,
                cacheTag: createImageCacheTag(context.serviceId),
                ...(context.commitTag ? { commitTag: context.commitTag } : {}),
                registryCredentials: context.registryCredentials ?? [],
                ...(context.supplyChain
                    ? { supplyChain: context.supplyChain }
                    : {}),
                // FEAT-044: a remote build leaves the image on the remote daemon,
                // so the tag/push/inspect must happen there too.
                ...(context.engine ? { engine: context.engine } : {}),
                ...(context.onStage ? { onStage: context.onStage } : {}),
                ...(context.onPublished
                    ? { onPublished: context.onPublished }
                    : {}),
                ...(context.onEvidence
                    ? { onEvidence: context.onEvidence }
                    : {}),
                ...(context.collectEvidence === true
                    ? { collectEvidence: true }
                    : {}),
                ...(context.onProgressLine
                    ? { onProgressLine: context.onProgressLine }
                    : {}),
                ...(context.signal ? { signal: context.signal } : {}),
            })
            return { image }
        })
    }
}
