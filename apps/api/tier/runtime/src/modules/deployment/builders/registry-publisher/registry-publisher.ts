import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    SupplyChainEvidence,
    SupplyChainPolicy,
} from '@deployer/contracts-entities'
import {
    findRegistryCredential,
    imageDigestOf,
    splitImageReference,
    toRegistryAuthConfig,
    type DockerEngineShape,
    type DockerError,
    type PushedImage,
    type RegistryCredential,
} from '@deployer/docker'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { ImageSupplyChain } from '../image-supply-chain/image-supply-chain'
import { registryPushConfig, type RegistryPushConfig } from '../registry-config'

/** What a build hands the publisher once its image exists. */
export type PublishArtifactInput = {
    readonly deploymentId: string
    /** The service the artifact belongs to; the supply-chain row records it. */
    readonly serviceId?: string | undefined
    /** The locally built tag, e.g. `deployer/<service>:<deployment>-<builder>`. */
    readonly image: string
    /**
     * FEAT-044: the engine that holds the image. A remote build's image exists on
     * the remote daemon only, so tagging, pushing and inspecting must run there.
     * Absent means the publisher's constructor engine (the local daemon).
     */
    readonly engine?: DockerEngineShape | undefined
    /** Cache tag to re-point at this image after a successful build. */
    readonly cacheTag?: string | undefined
    /**
     * DEPLOY-050: the tag a repeat build of the same commit/builder/commands looks for, so it can
     * skip the build. Local only — a registry deploy is pinned by digest and never skips.
     */
    readonly commitTag?: string | undefined
    /**
     * The stored registry credentials. The push authenticates with the one serving the configured
     * registry's host — the SAME row the swarm tasks and the pull path use.
     */
    readonly registryCredentials: readonly RegistryCredential[]
    /** C10: the sealed supply-chain policy; absent keeps the image unverified (legacy plans). */
    readonly supplyChain?: SupplyChainPolicy | undefined
    /** C05: the executor's stage markers for failure attribution. */
    readonly onStage?:
        ((stage: 'push' | 'sbom' | 'finalize') => void) | undefined
    /** C05: reported after the digest is recorded, for the attempt ledger. */
    readonly onPublished?:
        ((published: { image: string; digest: string }) => void) | undefined
    /** C05: SBOM/signature evidence for the artifact record. */
    readonly onEvidence?:
        | ((evidence: {
              readonly sbom: SupplyChainEvidence['sbom']
              readonly cosign: SupplyChainEvidence['cosign'] | null
              readonly document: Record<string, unknown> | null
          }) => void)
        | undefined
    /** C05: collect an evidence-only SBOM when no supply-chain policy is sealed. */
    readonly collectEvidence?: boolean | undefined
    readonly onProgressLine?: ((line: string) => void) | undefined
    readonly signal?: AbortSignal | undefined
}

/** Where the digest is recorded: the deployment's release manifest. */
export type ReleaseArtifactRecorder = {
    readonly recordReleaseArtifact: (
        deploymentId: string,
        artifact: { image: string; digest: string; recordedAt: string }
    ) => Promise<unknown>
    /** C10: merge the verified evidence into the sealed release plan. */
    readonly recordReleaseSupplyChain?:
        | ((
              deploymentId: string,
              evidence: SupplyChainEvidence
          ) => Promise<unknown>)
        | undefined
    /** C10: persist the SBOM row for this image. */
    readonly recordImageSupplyChain?:
        | ((record: {
              deploymentId: string
              serviceId: string
              image: string
              digest: string
              evidence: SupplyChainEvidence
              document: Record<string, unknown> | null
          }) => Promise<unknown>)
        | undefined
}

/**
 * RegistryPublisher — the one place a built image leaves this machine, and the
 * one place its digest is written down.
 *
 * ── WHY THE DIGEST AND NOT THE TAG ─────────────────────────────────────────
 * A tag is mutable: whatever `deployer/x:deploy-1-dockerfile` points at after
 * the next push is not what this deployment built. A node that pulls a tag can
 * therefore run a different image than the builder tested, while a node that
 * pulls `repo@sha256:…` cannot. So the deployment's image IS the digest
 * reference, and the manifest records the same digest.
 *
 * ── WHY null IS NOT A FAKE SUCCESS ─────────────────────────────────────────
 * No `DEPLOYER_REGISTRY` means the platform is single-node and images never
 * need to move; the local tag is the artifact, and its digest is the engine's
 * answer for that image (repo digest, or its local id). A push that fails is an
 * ERROR, never a silent null.
 *
 * A plain collaborator, not an Effect tag: the builder's Effect requirements are
 * fixed by the queue worker's context, so it takes the engine and the recorder
 * as constructor arguments (the same shape every builder strategy uses).
 */
export class RegistryPublisher {
    constructor(
        private readonly engine: DockerEngineShape,
        private readonly recorder: ReleaseArtifactRecorder,
        private readonly config: RegistryPushConfig | null = registryPushConfig(),
        private readonly supplyChain: ImageSupplyChain | null = null
    ) {}

    /**
     * Seed the NEXT build of this service from this image's layers, then push. A
     * local tag shares layers with the source image: nothing is copied, and the
     * cache tag is never pushed (a registry tag nobody deploys is just garbage).
     */
    publish(
        input: PublishArtifactInput
    ): Effect.Effect<string, DockerError | RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            // The engine that holds the image. A remote build's layers never reach
            // the local daemon, so using `this.engine` here would fail on a tag.
            const engine = input.engine ?? this.engine
            // Both tags point at the image THIS build produced: the next build imports its layers
            // (`cacheTag`) and recognises a repeat build of the same commit (`commitTag`).
            for (const seed of [input.cacheTag, input.commitTag]) {
                if (seed === undefined) continue
                const { repository, tag } = splitImageReference(seed)
                yield* engine.images
                    .tag(input.image, { repository, tag })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Could not seed the build cache ${seed}: ${error._tag}`
                            )
                        )
                    )
            }

            const config = this.config
            let published: { image: string; digest: string }
            if (config === null) {
                // Single node: the tag is the artifact, and the engine can still name the exact
                // bytes (repo digest when the base was pulled, else the local image id), so the
                // row gets a digest without a registry.
                input.onStage?.('finalize')
                const info = yield* engine.images.inspect(input.image)
                published = {
                    image: input.image,
                    digest: imageDigestOf(info),
                }
                yield* this.record(input.deploymentId, published)
            } else {
                input.onStage?.('push')
                const { repository, tag } = splitImageReference(input.image)
                const targetRepository = `${config.prefix}/${repository}`
                const target = `${targetRepository}:${tag}`
                yield* engine.images.tag(input.image, {
                    repository: targetRepository,
                    tag,
                })
                const credential = findRegistryCredential(
                    target,
                    input.registryCredentials
                )
                const pushed: PushedImage = yield* engine.images.push(target, {
                    ...(credential === null
                        ? {}
                        : { registryAuth: toRegistryAuthConfig(credential) }),
                    ...(input.onProgressLine
                        ? { onProgressLine: input.onProgressLine }
                        : {}),
                    ...(input.signal ? { signal: input.signal } : {}),
                })
                published = { image: pushed.image, digest: pushed.digest }
                input.onStage?.('finalize')
                yield* this.record(input.deploymentId, published)
            }
            // C05: the executor records the same immutable reference on the attempt
            // ledger. Reported only after the digest write, so a failed write never
            // hands the caller an artifact the release manifest does not know.
            input.onPublished?.(published)
            // C10: verify and persist the supply-chain evidence BEFORE the runner may
            // start these bytes. A `required` policy refuses here, with the previous
            // release still serving.
            yield* this.collectEvidence(input, published)
            return published.image
        })
    }

    /**
     * C05: report SBOM/signature evidence to the artifact ledger. When a policy
     * ran, its own evidence is used (and a refusal has already failed here);
     * otherwise, when the caller asked, the real generator runs without a
     * refusal policy so a default deploy still gets an honest record.
     */
    private collectEvidence(
        input: PublishArtifactInput,
        published: { image: string; digest: string }
    ): Effect.Effect<void, RuntimeInvalid> {
        const supplyChain = this.supplyChain
        return Effect.gen({ self: this }, function* () {
            const verified = yield* this.verifySupplyChain(input, published)
            if (verified !== null) {
                input.onEvidence?.({
                    sbom: verified.evidence.sbom,
                    cosign: verified.evidence.cosign,
                    document: verified.document,
                })
                return
            }
            if (input.collectEvidence !== true || supplyChain === null) return
            input.onStage?.('sbom')
            const evidence = yield* supplyChain.generateArtifactSbom({
                image: published.image,
                digest: published.digest,
            })
            input.onEvidence?.(evidence)
        })
    }

    private verifySupplyChain(
        input: PublishArtifactInput,
        published: { image: string; digest: string }
    ): Effect.Effect<
        {
            readonly evidence: SupplyChainEvidence
            readonly document: Record<string, unknown> | null
        } | null,
        RuntimeInvalid
    > {
        const policy = input.supplyChain
        if (
            policy === undefined ||
            !policy.enabled ||
            this.supplyChain === null
        ) {
            return Effect.succeed(null)
        }
        const supplyChain = this.supplyChain
        const recorder = this.recorder
        const localImage = this.config === null
        return Effect.gen(function* () {
            input.onStage?.('sbom')
            const verified = yield* supplyChain.verify({
                deploymentId: input.deploymentId,
                serviceId: input.serviceId ?? '',
                image: published.image,
                digest: published.digest,
                policy,
                localImage,
            })
            const evidence = verified.evidence
            if (recorder.recordReleaseSupplyChain !== undefined) {
                yield* fromAbortable(
                    () =>
                        recorder.recordReleaseSupplyChain?.(
                            input.deploymentId,
                            evidence
                        ) ?? Promise.resolve(),
                    (cause) => cause
                ).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Supply-chain evidence for ${published.image} could not be merged into the release plan: ${cause instanceof Error ? cause.message : String(cause)}`
                        )
                    )
                )
            }
            if (recorder.recordImageSupplyChain !== undefined) {
                yield* fromAbortable(
                    () =>
                        recorder.recordImageSupplyChain?.({
                            deploymentId: input.deploymentId,
                            serviceId: input.serviceId ?? '',
                            image: published.image,
                            digest: published.digest,
                            evidence,
                            document: verified.document,
                        }) ?? Promise.resolve(),
                    (cause) => cause
                ).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `SBOM row for ${published.image} could not be persisted: ${cause instanceof Error ? cause.message : String(cause)}`
                        )
                    )
                )
            }
            return verified
        })
    }

    /** The digest is written down BEFORE the deployment runs, so a failure to record it fails the deploy. */
    private record(
        deploymentId: string,
        artifact: { image: string; digest: string }
    ): Effect.Effect<void, RuntimeInvalid> {
        return Effect.tryPromise({
            try: () =>
                this.recorder.recordReleaseArtifact(deploymentId, {
                    image: artifact.image,
                    digest: artifact.digest,
                    recordedAt: new Date().toISOString(),
                }),
            catch: (cause) =>
                new RuntimeInvalid({
                    reason: `Image ${artifact.image} was produced but its digest could not be recorded in the release manifest: ${cause instanceof Error ? cause.message : String(cause)}`,
                }),
        })
    }
}
