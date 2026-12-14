import { Context, Effect, Result } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    imageAutoUpdateActionSchema,
    normalizeImageAutoUpdatePolicy,
    prebuiltImageOf,
    type ImageAutoUpdateAction,
    type ImageAutoUpdatePolicy,
    type ImageAutoUpdateStatus,
} from '@deployer/contracts-entities'
import { imageDigestFromReference } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { RuntimeNotFound } from '../../../../core/runtime.errors'
import {
    DeploymentRepositoryPort,
    ImageAutoUpdateDeploymentsPort,
} from '../../ports/deployment.ports'

import { RegistryImageDigest } from '../registry-image-digest/registry-image-digest.service'

import type { RegistryImageDigestRequirements } from '../registry-image-digest/registry-image-digest.service'
import type { ImageAutoUpdateCandidate } from '../../repositories/deployment.repository'

/**
 * FEAT-069: the per-service prebuilt-image auto-updater.
 *
 * One sweep reads every service whose saved `builderConfig.autoUpdate` is
 * enabled, resolves its configured image tag's digest with the platform's
 * existing registry credentials, and compares it with the newest successful
 * non-preview release. A changed digest queues a normal deployment through the
 * same trigger path a person (or webhook) uses — the `external` builder runs no
 * build, and the release still goes through the image scan gate.
 *
 * It is deliberately conservative:
 *  - only a prebuilt image source is eligible; a repository service is recorded
 *    `unsupported` and nothing else is deployed;
 *  - a registry that cannot return a digest is `failed`, never `unchanged`;
 *  - failures back off exponentially (capped at six hours) and an in-flight
 *    release is never replaced by another auto-update attempt;
 *  - a deployment already queued by the updater that later FAILS records a
 *    failure on the next pass and backs off before trying again, so a broken
 *    image cannot tight-loop.
 *
 * Status lives in `services.metadata.autoUpdate` and is mirrored onto the
 * deployment that was checked / queued, so the screen and the release history
 * agree.
 */

const FAILURE_BACKOFF_CAP_SECONDS = 6 * 60 * 60
const DEFAULT_SWEEP_INTERVAL_SECONDS = 60

function sweepIntervalMs(): number {
    const parsed = Number(
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime sweep interval, not a build variable
        process.env.IMAGE_AUTO_UPDATE_SWEEP_INTERVAL_SECONDS ??
            DEFAULT_SWEEP_INTERVAL_SECONDS
    )
    return Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : 60_000
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

type StoredAutoUpdate = ImageAutoUpdateStatus & {
    readonly failureCount: number
    readonly nextCheckAt: string | null
    readonly pendingDeploymentId: string | null
}

function storedAutoUpdate(
    metadata: Record<string, unknown> | null
): StoredAutoUpdate {
    const stored = isRecord(metadata?.autoUpdate) ? metadata.autoUpdate : {}
    const action = imageAutoUpdateActionSchema.safeParse(stored.lastAction)
    return {
        lastCheckedAt: stringOrNull(stored.lastCheckedAt),
        lastDigest: stringOrNull(stored.lastDigest),
        lastAction: action.success ? action.data : null,
        reason: stringOrNull(stored.reason),
        failureCount:
            typeof stored.failureCount === 'number' &&
            Number.isInteger(stored.failureCount) &&
            stored.failureCount >= 0
                ? stored.failureCount
                : 0,
        nextCheckAt: stringOrNull(stored.nextCheckAt),
        pendingDeploymentId: stringOrNull(stored.pendingDeploymentId),
    }
}

function publicStatus(status: StoredAutoUpdate): ImageAutoUpdateStatus {
    return {
        lastCheckedAt: status.lastCheckedAt,
        lastDigest: status.lastDigest,
        lastAction: status.lastAction,
        reason: status.reason,
    }
}

/** The digest the release in force actually ran, from row → manifest → pinned reference. */
function recordedDigestOf(deployment: {
    readonly imageDigest?: string | null
    readonly containerImage?: string | null
    readonly releaseManifest?: unknown
}): string | null {
    const direct = stringOrNull(deployment.imageDigest)
    if (direct !== null) return direct.toLowerCase()

    const manifest = isRecord(deployment.releaseManifest)
        ? deployment.releaseManifest
        : null
    const artifact = isRecord(manifest?.artifact) ? manifest.artifact : null
    const recorded = stringOrNull(artifact?.digest)
    if (recorded !== null) return recorded.toLowerCase()

    return imageDigestFromReference(
        stringOrNull(deployment.containerImage) ?? ''
    )
}

function isTerminal(status: string): boolean {
    return status === 'success' || status === 'failed' || status === 'cancelled'
}

function failureBackoffSeconds(
    policy: ImageAutoUpdatePolicy,
    failureCount: number
): number {
    const exponent = Math.max(0, failureCount - 1)
    return Math.min(
        policy.intervalSeconds * 2 ** exponent,
        FAILURE_BACKOFF_CAP_SECONDS
    )
}

function nextCheckAfter(
    now: Date,
    policy: ImageAutoUpdatePolicy,
    failureCount: number
): string {
    const seconds =
        failureCount > 0
            ? failureBackoffSeconds(policy, failureCount)
            : policy.intervalSeconds
    return new Date(now.getTime() + seconds * 1000).toISOString()
}

function isDue(
    status: StoredAutoUpdate,
    policy: ImageAutoUpdatePolicy,
    now: Date
): boolean {
    if (status.nextCheckAt !== null) {
        const next = Date.parse(status.nextCheckAt)
        if (Number.isFinite(next)) return now.getTime() >= next
    }
    if (status.lastCheckedAt !== null) {
        const last = Date.parse(status.lastCheckedAt)
        if (Number.isFinite(last)) {
            return now.getTime() >= last + policy.intervalSeconds * 1000
        }
    }
    return true
}

function failureMessage(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/**
 * E10: the read-only answer to "would the configured image tag now resolve to
 * a different digest than the deployment in force?". Nothing is queued and no
 * stored status is written; `unknown` is honest whenever a digest could not
 * be compared, with the reason named.
 */
export type ImageUpdateComparison = {
    serviceId: string
    image: string | null
    runningDigest: string | null
    registryDigest: string | null
    verdict: 'current' | 'update_available' | 'unknown'
    source: 'registry' | 'pinned_reference' | 'none'
    reason: string | null
    checkedAt: string
}

export type DeploymentImageAutoUpdateRequirements =
    | DeploymentRepositoryPort
    | ImageAutoUpdateDeploymentsPort
    | RegistryImageDigest
    | RegistryImageDigestRequirements

export type DeploymentImageAutoUpdateShape =
    ServiceLifecycleShape<DeploymentImageAutoUpdateRequirements> & {
        /** One pass. Returns the number of services whose digest was actually checked. */
        readonly sweep: () => Effect.Effect<
            number,
            never,
            DeploymentImageAutoUpdateRequirements
        >
        /** Read-only comparison: access-checked, queues nothing, persists nothing. */
        readonly compare: (
            serviceId: string,
            requesterId: string,
            requesterPlatformRole: import('@deployer/auth').PlatformRole | null
        ) => Effect.Effect<
            ImageUpdateComparison,
            unknown,
            DeploymentImageAutoUpdateRequirements
        >
        /** Manual "Check now": access-checked, ignores the schedule, persists the outcome. */
        readonly checkNow: (
            serviceId: string,
            requesterId: string,
            requesterPlatformRole: import('@deployer/auth').PlatformRole | null
        ) => Effect.Effect<
            {
                serviceId: string
                status: ImageAutoUpdateStatus
                message: string
            },
            unknown,
            DeploymentImageAutoUpdateRequirements
        >
    }

export class DeploymentImageAutoUpdate extends Context.Service<
    DeploymentImageAutoUpdate,
    DeploymentImageAutoUpdateShape
>()('runtime/DeploymentImageAutoUpdate') {
    static readonly live = class DeploymentImageAutoUpdateImpl implements DeploymentImageAutoUpdateShape {
        onStart(): Effect.Effect<void> {
            return Effect.void
        }

        onStop(): Effect.Effect<void> {
            return Effect.void
        }

        run(): Effect.Effect<
            void,
            unknown,
            DeploymentImageAutoUpdateRequirements
        > {
            return Effect.forever(
                this.sweep()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Image auto-update sweep failed: ${failureMessage(error)}`
                            )
                        )
                    )
                    .pipe(Effect.andThen(Effect.sleep(sweepIntervalMs())))
            )
        }

        sweep(): ReturnType<DeploymentImageAutoUpdateShape['sweep']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DeploymentRepositoryPort
                const candidates = yield* Effect.tryPromise({
                    try: () => repository.listImageAutoUpdateCandidates(),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Image auto-update sweep could not read candidates: ${failureMessage(error)}`
                        ).pipe(Effect.as([] as ImageAutoUpdateCandidate[]))
                    )
                )
                const now = new Date()
                let checked = 0

                for (const candidate of candidates) {
                    const policy = normalizeImageAutoUpdatePolicy(
                        candidate.builderConfig?.autoUpdate
                    )
                    if (!policy.enabled) continue
                    const status = storedAutoUpdate(candidate.metadata)
                    if (!isDue(status, policy, now)) continue

                    yield* this.checkCandidate(candidate, policy, {
                        now,
                        force: false,
                    })
                    checked += 1
                }
                return checked
            })
        }

        // `Effect.gen` cannot infer `R` through this service's self-referential
        // `Shape` under the current effect typings (the existing `checkNow` has
        // the same debt). The cast restores the declared context; every service
        // the generator yields is provided by the runtime module.
        compare(
            serviceId: string,
            requesterId: string,
            requesterPlatformRole: import('@deployer/auth').PlatformRole | null
        ): ReturnType<DeploymentImageAutoUpdateShape['compare']> {
            return Effect.gen(function* () {
                const checkedAt = new Date().toISOString()
                const deployments = yield* ImageAutoUpdateDeploymentsPort
                yield* deployments.assertServiceWriteAccess(
                    serviceId,
                    requesterId,
                    requesterPlatformRole
                )

                const repository = yield* DeploymentRepositoryPort
                const candidate = yield* Effect.tryPromise({
                    try: () =>
                        repository.findImageAutoUpdateCandidate(serviceId),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.mapError(
                        (cause) =>
                            new RuntimeNotFound({
                                reason: `Service '${serviceId}' could not be read: ${failureMessage(cause)}`,
                            })
                    )
                )
                if (candidate === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${serviceId}' not found`,
                    })
                }

                const deployment = candidate.deployment
                const runningDigest =
                    deployment === null ? null : recordedDigestOf(deployment)
                const image = prebuiltImageOf(candidate)
                if (image === null) {
                    return {
                        serviceId,
                        image: null,
                        runningDigest,
                        registryDigest: null,
                        verdict: 'unknown' as const,
                        source: 'none' as const,
                        reason: 'Only a service whose source is a prebuilt container image can be compared. This service deploys from a repository, so no image digest was resolved.',
                        checkedAt,
                    }
                }

                const pinned = imageDigestFromReference(image) !== null
                if (deployment === null) {
                    return {
                        serviceId,
                        image,
                        runningDigest: null,
                        registryDigest: null,
                        verdict: 'unknown' as const,
                        source: pinned
                            ? ('pinned_reference' as const)
                            : ('none' as const),
                        reason: 'No successful non-preview deployment exists to compare against; deploy this service once, then its image can be compared.',
                        checkedAt,
                    }
                }

                const registry = yield* RegistryImageDigest
                const resolved = yield* Effect.result(
                    registry.resolveDigest(image)
                )
                if (Result.isFailure(resolved)) {
                    return {
                        serviceId,
                        image,
                        runningDigest,
                        registryDigest: null,
                        verdict: 'unknown' as const,
                        source: pinned
                            ? ('pinned_reference' as const)
                            : ('none' as const),
                        reason: resolved.failure.reason,
                        checkedAt,
                    }
                }
                const registryDigest = resolved.success.digest.toLowerCase()
                const source = pinned
                    ? ('pinned_reference' as const)
                    : ('registry' as const)
                if (runningDigest === null) {
                    return {
                        serviceId,
                        image,
                        runningDigest: null,
                        registryDigest,
                        verdict: 'unknown' as const,
                        source,
                        reason: `The deployment in force (${deployment.id}) records no image digest, so '${image}' cannot be compared.`,
                        checkedAt,
                    }
                }

                return {
                    serviceId,
                    image,
                    runningDigest,
                    registryDigest,
                    verdict:
                        registryDigest === runningDigest
                            ? ('current' as const)
                            : ('update_available' as const),
                    source,
                    reason: null,
                    checkedAt,
                }
            }) as Effect.Effect<
                ImageUpdateComparison,
                unknown,
                DeploymentImageAutoUpdateRequirements
            >
        }

        checkNow(
            serviceId: string,
            requesterId: string,
            requesterPlatformRole: import('@deployer/auth').PlatformRole | null
        ): ReturnType<DeploymentImageAutoUpdateShape['checkNow']> {
            return Effect.gen({ self: this }, function* () {
                const deployments = yield* ImageAutoUpdateDeploymentsPort
                yield* deployments.assertServiceWriteAccess(
                    serviceId,
                    requesterId,
                    requesterPlatformRole
                )

                const repository = yield* DeploymentRepositoryPort
                const candidate = yield* Effect.tryPromise({
                    try: () =>
                        repository.findImageAutoUpdateCandidate(serviceId),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.mapError(
                        (cause) =>
                            new RuntimeNotFound({
                                reason: `Service '${serviceId}' could not be read: ${failureMessage(cause)}`,
                            })
                    )
                )
                if (candidate === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${serviceId}' not found`,
                    })
                }

                const now = new Date()
                const policy = normalizeImageAutoUpdatePolicy(
                    candidate.builderConfig?.autoUpdate
                )
                const recorded = yield* this.checkCandidate(candidate, policy, {
                    now,
                    force: true,
                    trigger: policy.enabled,
                })
                return {
                    serviceId,
                    status: publicStatus(recorded),
                    message:
                        recorded.reason ??
                        'The image check completed without a change.',
                }
            })
        }

        private persist(
            candidate: ImageAutoUpdateCandidate,
            previous: StoredAutoUpdate,
            patch: {
                lastCheckedAt: string
                lastDigest: string | null
                lastAction: ImageAutoUpdateAction
                reason: string
            },
            next: {
                failureCount: number
                nextCheckAt: string | null
                pendingDeploymentId: string | null
            }
        ): Effect.Effect<StoredAutoUpdate, never, DeploymentRepositoryPort> {
            return Effect.gen(function* () {
                const repository = yield* DeploymentRepositoryPort
                const status: StoredAutoUpdate = {
                    ...previous,
                    ...patch,
                    ...next,
                }
                yield* Effect.tryPromise({
                    try: () =>
                        repository.mergeServiceMetadata(candidate.serviceId, {
                            autoUpdate: status,
                        }),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Image auto-update status for ${candidate.serviceId} could not be saved: ${failureMessage(error)}`
                        )
                    )
                )
                if (candidate.deployment !== null) {
                    const deploymentId = candidate.deployment.id
                    yield* Effect.tryPromise({
                        try: () =>
                            repository.mergeMetadata(deploymentId, {
                                autoUpdate: publicStatus(status),
                            }),
                        catch: (cause) => cause,
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Image auto-update status for deployment ${deploymentId} could not be saved: ${failureMessage(error)}`
                            )
                        )
                    )
                }
                yield* Effect.logInfo(
                    `Image auto-update ${candidate.serviceId}: ${patch.lastAction} (${patch.reason})`
                )
                return status
            })
        }

        private checkCandidate(
            candidate: ImageAutoUpdateCandidate,
            policy: ImageAutoUpdatePolicy,
            input: {
                readonly now: Date
                readonly force: boolean
                /** `false` for a manual look while the policy is disabled: report, never queue. */
                readonly trigger?: boolean
            }
        ): Effect.Effect<
            StoredAutoUpdate,
            never,
            DeploymentImageAutoUpdateRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DeploymentRepositoryPort
                const previous = storedAutoUpdate(candidate.metadata)
                if (!input.force && !isDue(previous, policy, input.now)) {
                    return previous
                }

                const checkedAt = input.now.toISOString()
                const unsupported = (
                    reason: string,
                    nextCheckAt = nextCheckAfter(input.now, policy, 0)
                ) =>
                    this.persist(
                        candidate,
                        previous,
                        {
                            lastCheckedAt: checkedAt,
                            lastDigest: previous.lastDigest,
                            lastAction: 'unsupported',
                            reason,
                        },
                        {
                            failureCount: previous.failureCount,
                            nextCheckAt,
                            pendingDeploymentId: previous.pendingDeploymentId,
                        }
                    )
                const failed = (reason: string) => {
                    const failureCount = previous.failureCount + 1
                    return this.persist(
                        candidate,
                        previous,
                        {
                            lastCheckedAt: checkedAt,
                            lastDigest: previous.lastDigest,
                            lastAction: 'failed',
                            reason,
                        },
                        {
                            failureCount,
                            nextCheckAt: nextCheckAfter(
                                input.now,
                                policy,
                                failureCount
                            ),
                            pendingDeploymentId: previous.pendingDeploymentId,
                        }
                    )
                }

                const image = prebuiltImageOf(candidate)
                if (image === null) {
                    return yield* unsupported(
                        'Only a service whose source is a prebuilt container image can be auto-updated. This service deploys from a repository, so it was left unchanged.'
                    )
                }
                if (candidate.deployment === null) {
                    return yield* unsupported(
                        'No successful non-preview deployment exists to compare against; deploy this service once, then auto-update can check its image.'
                    )
                }
                const deployment = candidate.deployment

                const registry = yield* RegistryImageDigest
                const resolved = yield* Effect.result(
                    registry.resolveDigest(image)
                )
                if (Result.isFailure(resolved)) {
                    return yield* failed(resolved.failure.reason)
                }
                const digest = resolved.success.digest.toLowerCase()
                const deployedDigest = recordedDigestOf(deployment)
                if (deployedDigest === null) {
                    return yield* failed(
                        `The deployment in force (${deployment.id}) records no image digest, so '${image}' cannot be compared.`
                    )
                }

                if (digest === deployedDigest) {
                    return yield* this.persist(
                        candidate,
                        previous,
                        {
                            lastCheckedAt: checkedAt,
                            lastDigest: digest,
                            lastAction: 'unchanged',
                            reason: `Image '${image}' still resolves to ${digest}, the digest of the deployment in force.`,
                        },
                        {
                            failureCount: 0,
                            nextCheckAt: nextCheckAfter(input.now, policy, 0),
                            pendingDeploymentId: null,
                        }
                    )
                }

                if (input.trigger === false) {
                    return yield* this.persist(
                        candidate,
                        previous,
                        {
                            lastCheckedAt: checkedAt,
                            lastDigest: digest,
                            lastAction: 'unsupported',
                            reason: `Image auto-update is disabled: '${image}' now resolves to ${digest}, while deployment ${deployment.id} records ${deployedDigest}. No release was queued.`,
                        },
                        {
                            failureCount: previous.failureCount,
                            nextCheckAt: nextCheckAfter(input.now, policy, 0),
                            pendingDeploymentId: previous.pendingDeploymentId,
                        }
                    )
                }

                const latest = yield* Effect.tryPromise({
                    try: () =>
                        repository.findLatestDeploymentForServiceEnvironment(
                            candidate.serviceId,
                            deployment.environment
                        ),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((error) => {
                        // The check itself succeeded; a read failure must not become "changed".
                        return Effect.logWarning(
                            `Image auto-update could not read the latest deployment of ${candidate.serviceId}: ${failureMessage(error)}`
                        ).pipe(Effect.as(null))
                    })
                )

                if (latest !== null && !isTerminal(latest.status)) {
                    return yield* this.persist(
                        candidate,
                        previous,
                        {
                            lastCheckedAt: checkedAt,
                            lastDigest: digest,
                            lastAction: 'unchanged',
                            reason: `Image '${image}' now resolves to ${digest}, but deployment ${latest.id} is still ${latest.status}; the next pass waits for it instead of queueing another.`,
                        },
                        {
                            failureCount: 0,
                            nextCheckAt: nextCheckAfter(input.now, policy, 0),
                            pendingDeploymentId: previous.pendingDeploymentId,
                        }
                    )
                }

                if (
                    previous.pendingDeploymentId !== null &&
                    latest !== null &&
                    latest.id === previous.pendingDeploymentId &&
                    (latest.status === 'failed' ||
                        latest.status === 'cancelled')
                ) {
                    return yield* failed(
                        `The auto-update deployment ${latest.id} ${latest.status}; backing off before trying image '${image}' again.`
                    )
                }

                // The sweep read the service before a network call; the operator may have
                // saved a different tag meanwhile. Re-read it so this check can never queue
                // a teardown/deploy of an image it did not compare.
                const fresh = yield* Effect.result(
                    Effect.tryPromise({
                        try: () =>
                            repository.findImageAutoUpdateCandidate(
                                candidate.serviceId
                            ),
                        catch: (cause) => cause,
                    })
                )
                if (Result.isFailure(fresh)) {
                    return yield* failed(
                        `The service could not be re-read before queueing image '${image}': ${failureMessage(fresh.failure)}`
                    )
                }
                const savedImage =
                    fresh.success === null
                        ? null
                        : prebuiltImageOf(fresh.success)
                if (savedImage !== image) {
                    return yield* failed(
                        `The saved image changed from '${image}' to '${savedImage ?? 'a repository source'}' while this check ran; no deployment was queued.`
                    )
                }

                const deployments = yield* ImageAutoUpdateDeploymentsPort
                const queued = yield* Effect.result(
                    deployments.triggerDeploymentForAutoUpdate({
                        serviceId: candidate.serviceId,
                        environment: deployment.environment,
                        ...(deployment.environmentId === null
                            ? {}
                            : { environmentId: deployment.environmentId }),
                    })
                )
                if (Result.isFailure(queued)) {
                    return yield* failed(
                        `Image '${image}' changed to ${digest}, but the update could not be queued: ${failureMessage(queued.failure)}`
                    )
                }

                // The queued release records the digest the tag resolved to, so the
                // NEXT check can compare against `image_digest` even when the runner
                // addresses a swarm service by tag and cannot inspect the pulled image.
                yield* Effect.tryPromise({
                    try: () =>
                        repository.recordReleaseArtifact(queued.success.id, {
                            image,
                            digest,
                            recordedAt: checkedAt,
                        }),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Image auto-update could not record the digest on deployment ${queued.success.id}: ${failureMessage(error)}`
                        )
                    )
                )

                const status = yield* this.persist(
                    candidate,
                    previous,
                    {
                        lastCheckedAt: checkedAt,
                        lastDigest: digest,
                        lastAction: 'updated',
                        reason: `Image '${image}' now resolves to ${digest}; queued deployment ${queued.success.id} in '${candidate.deployment.environment}'.`,
                    },
                    {
                        failureCount: 0,
                        nextCheckAt: nextCheckAfter(input.now, policy, 0),
                        pendingDeploymentId: queued.success.id,
                    }
                )

                // Make the queued release itself say why it exists.
                yield* Effect.tryPromise({
                    try: () =>
                        repository.mergeMetadata(queued.success.id, {
                            autoUpdate: publicStatus(status),
                        }),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Image auto-update status for the queued deployment ${queued.success.id} could not be saved: ${failureMessage(error)}`
                        )
                    )
                )
                return status
            })
        }
    }
}
