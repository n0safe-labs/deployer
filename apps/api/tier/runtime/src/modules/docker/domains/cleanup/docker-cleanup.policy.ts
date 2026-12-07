/**
 * FEAT-051 — the pure half of the Docker cleanup policy.
 *
 * The sweeper only executes what these functions decide. Keeping the plan pure
 * is what makes the dangerous part reviewable: the protection rules for running
 * services, managed databases, newest successful deployments and explicit
 * exclusions are testable without an engine or a database.
 */

import {
    DEFAULT_DOCKER_CLEANUP_POLICY,
    dockerCleanupPolicySchema,
    type DockerCleanupDiskUsage,
    type DockerCleanupPolicy,
    type DockerCleanupScopeCounts,
    type DockerCleanupTrigger,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

export type CleanupContainer = {
    readonly id: string
    readonly name: string
    readonly image: string
    readonly imageId: string
    readonly state: string
    readonly createdAt: Date | null
    readonly labels: Readonly<Record<string, string>>
    /** Named volumes the container mounts; anonymous volumes are not included. */
    readonly volumeNames: readonly string[]
}

export type CleanupImage = {
    readonly id: string
    readonly tags: readonly string[]
    readonly digests: readonly string[]
    readonly createdAt: Date | null
    readonly sizeBytes: number
}

export type CleanupVolume = {
    readonly name: string
    readonly driver: string | null
    readonly createdAt: Date | null
    readonly labels: Readonly<Record<string, string>>
    /** The engine's `UsageData.Size` when it reports one. */
    readonly usageBytes: number | null
}

export type CleanupNetwork = {
    readonly id: string
    readonly name: string
    readonly driver: string | null
    readonly scope: string | null
    readonly createdAt: Date | null
    readonly labels: Readonly<Record<string, string>>
    readonly containerIds: readonly string[]
}

/**
 * What the database knows must survive a sweep, regardless of age or tags.
 *
 * The engine snapshot adds the rest (running containers and the volumes/images
 * they already hold), because a running service can exist without a fresh row.
 */
export type CleanupProtectedResources = {
    /** Tags, `repo@digest` references and bare digests of newest successful/active deployments and managed databases. */
    readonly imageReferences: readonly string[]
    /** Deployment ids that latest successes/in-flight work still own. */
    readonly deploymentIds: readonly string[]
    /** Exact container names recorded on a protected deployment. */
    readonly containerNames: readonly string[]
    /** Prefixes for swarm task containers (managed databases, the platform's own database). */
    readonly containerNamePrefixes: readonly string[]
    /** Data volumes that must never be treated as dangling. */
    readonly volumeNames: readonly string[]
    /** Networks that must never be treated as unused. */
    readonly networkNames: readonly string[]
}

export type CleanupImageTarget = {
    readonly id: string
    readonly references: readonly string[]
    readonly sizeBytes: number
}

export type CleanupContainerTarget = {
    readonly id: string
    readonly name: string
}

export type CleanupVolumeTarget = {
    readonly name: string
    readonly usageBytes: number | null
}

export type CleanupNetworkTarget = {
    readonly id: string
    readonly name: string
}

export type DockerCleanupPlan = {
    readonly images: readonly CleanupImageTarget[]
    readonly containers: readonly CleanupContainerTarget[]
    readonly volumes: readonly CleanupVolumeTarget[]
    readonly networks: readonly CleanupNetworkTarget[]
    /** Whether the builder cache should be pruned. */
    readonly builderCache: boolean
}

export type CleanupTriggerDecision = {
    readonly shouldRun: boolean
    readonly reason: string | null
}

const HOUR_MS = 60 * 60 * 1000

/** Containers a cleanup may remove: stopped before it starts, never paused/running/removing. */
const STOPPED_CONTAINER_STATES = new Set(['exited', 'created'])

/** Engine networks a cleanup must never remove, whatever their attachment map says. */
const PROTECTED_NETWORK_NAMES = new Set([
    'bridge',
    'host',
    'none',
    'ingress',
    'deployer-platform',
    'deployer-platform-overlay',
    'deployer-managed-databases',
])

/** Platform-owned volume names keep their own lifecycle; they are never "dangling". */
const PROTECTED_NAME_PREFIXES = ['deployer-', 'deployer_']

const cleanName = (value: string): string => value.replace(/^\/+/, '')

const isDeployerLabel = (labels: Readonly<Record<string, string>>): boolean =>
    Object.keys(labels).some((key) => key.startsWith('deployer.'))

const isExcluded = (value: string, exclusions: readonly string[]): boolean =>
    exclusions.some((prefix) => value.startsWith(prefix))

const hasBuiltInProtectedPrefix = (value: string): boolean =>
    PROTECTED_NAME_PREFIXES.some((prefix) => value.startsWith(prefix))

const ageInHours = (now: Date, createdAt: Date | null): number | null =>
    createdAt === null ? null : (now.getTime() - createdAt.getTime()) / HOUR_MS

const oldEnough = (
    now: Date,
    createdAt: Date | null,
    minAgeHours: number
): boolean => {
    const age = ageInHours(now, createdAt)
    return age !== null && age >= minAgeHours
}

/** A bare `sha256:…` digest and the tail of a `repo@sha256:…` reference name the same bytes. */
const digestOf = (reference: string): string | null => {
    const at = reference.lastIndexOf('@')
    if (at !== -1) return reference.slice(at + 1)
    return /^sha256:[0-9a-f]{64}$/i.test(reference) ? reference : null
}

/** Parse a stored policy, falling back to the safe default on absent or invalid rows. */
export function normalizeCleanupPolicy(value: unknown): DockerCleanupPolicy {
    if (value === null || value === undefined) {
        return DEFAULT_DOCKER_CLEANUP_POLICY
    }
    const parsed = dockerCleanupPolicySchema.safeParse(value)
    return parsed.success ? parsed.data : DEFAULT_DOCKER_CLEANUP_POLICY
}

/**
 * Decide whether a trigger should run.
 *
 * Scheduled runs obey the disk threshold; a manual trigger bypasses only that
 * threshold (an operator asked for it explicitly), never the enabled switch or
 * the dry-run mode. A scheduled run without a disk reading is not a reason to
 * delete anything, so it waits for the next tick.
 */
export function evaluateCleanupTrigger(input: {
    readonly policy: DockerCleanupPolicy
    readonly disk: DockerCleanupDiskUsage | null
    readonly trigger: DockerCleanupTrigger
}): CleanupTriggerDecision {
    if (!input.policy.enabled) {
        return { shouldRun: false, reason: 'policy-disabled' }
    }
    if (input.trigger === 'manual') {
        return { shouldRun: true, reason: null }
    }
    if (input.disk === null) {
        return { shouldRun: false, reason: 'disk-unavailable' }
    }
    if (
        input.policy.diskThresholdPercent !== null &&
        input.disk.usedPercent >= input.policy.diskThresholdPercent
    ) {
        return { shouldRun: true, reason: null }
    }
    if (
        input.policy.minFreeBytes !== null &&
        input.disk.freeBytes <= input.policy.minFreeBytes
    ) {
        return { shouldRun: true, reason: null }
    }
    return { shouldRun: false, reason: 'below-threshold' }
}

/** The one place a node decides what this run may delete. */
export function planDockerCleanup(input: {
    readonly policy: DockerCleanupPolicy
    readonly now: Date
    readonly containers: readonly CleanupContainer[]
    readonly images: readonly CleanupImage[]
    readonly volumes: readonly CleanupVolume[]
    readonly networks: readonly CleanupNetwork[]
    readonly protectedResources: CleanupProtectedResources
}): DockerCleanupPlan {
    const { policy, now, protectedResources } = input
    const exclusions = policy.exclusions
    const minAge = policy.minAgeHours

    const containers = planContainers({
        policy,
        now,
        containers: input.containers,
        protectedResources,
        exclusions,
    })

    const imageTargets = policy.scopes.images
        ? planImages({
              policy,
              now,
              images: input.images,
              containers: input.containers,
              protectedResources,
              exclusions,
          })
        : []

    const volumes = policy.scopes.danglingVolumes
        ? planVolumes({
              now,
              minAge,
              volumes: input.volumes,
              containers: input.containers,
              protectedResources,
              exclusions,
          })
        : []

    const networks = policy.scopes.unusedNetworks
        ? planNetworks({
              now,
              minAge,
              networks: input.networks,
              protectedResources,
              exclusions,
          })
        : []

    return {
        containers,
        images: imageTargets,
        volumes,
        networks,
        builderCache: policy.scopes.builderCache,
    }
}

function planContainers(input: {
    readonly policy: DockerCleanupPolicy
    readonly now: Date
    readonly containers: readonly CleanupContainer[]
    readonly protectedResources: CleanupProtectedResources
    readonly exclusions: readonly string[]
}): CleanupContainerTarget[] {
    if (!input.policy.scopes.stoppedContainers) return []

    const protectedNames = new Set(
        input.protectedResources.containerNames.map(cleanName)
    )
    const protectedDeployments = new Set(input.protectedResources.deploymentIds)

    return input.containers.flatMap((container) => {
        if (!STOPPED_CONTAINER_STATES.has(container.state)) return []
        if (
            !oldEnough(input.now, container.createdAt, input.policy.minAgeHours)
        ) {
            return []
        }

        const name = cleanName(container.name)
        if (protectedNames.has(name)) return []
        if (
            input.protectedResources.containerNamePrefixes.some((prefix) =>
                name.startsWith(prefix)
            )
        ) {
            return []
        }
        if (
            container.labels['deployer.managed_kind'] === 'database' ||
            container.labels['deployer.managed_reason'] === 'global_db' ||
            container.labels['deployer.database_id'] !== undefined
        ) {
            return []
        }
        const deploymentId = container.labels['deployer.deployment_id']
        if (
            deploymentId !== undefined &&
            protectedDeployments.has(deploymentId)
        ) {
            return []
        }
        if (isExcluded(name, input.exclusions)) return []

        return [{ id: container.id, name }]
    })
}

function planImages(input: {
    readonly policy: DockerCleanupPolicy
    readonly now: Date
    readonly images: readonly CleanupImage[]
    readonly containers: readonly CleanupContainer[]
    readonly protectedResources: CleanupProtectedResources
    readonly exclusions: readonly string[]
}): CleanupImageTarget[] {
    // An image a container still names is never pruned, even when that
    // container is itself old enough to be removed in this run. The next sweep
    // sees it dangling and applies the age policy again — one change at a time.
    const containerImageIds = new Set(
        input.containers
            .map((container) => container.imageId)
            .filter((value) => value.length > 0)
    )
    const protectedReferences = new Set(
        input.protectedResources.imageReferences
    )
    const protectedDigests = new Set(
        [...protectedReferences]
            .map(digestOf)
            .filter((value): value is string => value !== null)
    )

    return input.images.flatMap((image) => {
        if (!oldEnough(input.now, image.createdAt, input.policy.minAgeHours)) {
            return []
        }
        if (input.policy.danglingImagesOnly && image.tags.length > 0) {
            return []
        }

        if (
            containerImageIds.has(image.id) ||
            protectedReferences.has(image.id) ||
            image.tags.some((tag) => protectedReferences.has(tag)) ||
            image.digests.some((digest) => protectedReferences.has(digest)) ||
            image.digests.some((digest) => {
                const tail = digestOf(digest)
                return tail !== null && protectedDigests.has(tail)
            })
        ) {
            return []
        }

        const references = [
            ...new Set(
                image.tags.length > 0
                    ? [...image.tags, ...image.digests]
                    : [image.id]
            ),
        ]
        if (
            references.some((reference) =>
                isExcluded(reference, input.exclusions)
            )
        ) {
            return []
        }

        return [
            {
                id: image.id,
                references,
                sizeBytes: image.sizeBytes,
            },
        ]
    })
}

function planVolumes(input: {
    readonly now: Date
    readonly minAge: number
    readonly volumes: readonly CleanupVolume[]
    readonly containers: readonly CleanupContainer[]
    readonly protectedResources: CleanupProtectedResources
    readonly exclusions: readonly string[]
}): CleanupVolumeTarget[] {
    const mounted = new Set(
        input.containers.flatMap((container) => container.volumeNames)
    )
    const protectedNames = new Set(input.protectedResources.volumeNames)

    return input.volumes.flatMap((volume) => {
        if (mounted.has(volume.name)) return []
        if (protectedNames.has(volume.name)) return []
        if (hasBuiltInProtectedPrefix(volume.name)) return []
        if (isDeployerLabel(volume.labels)) return []
        if (volume.driver !== null && volume.driver !== 'local') return []
        if (!oldEnough(input.now, volume.createdAt, input.minAge)) return []
        if (isExcluded(volume.name, input.exclusions)) return []

        return [{ name: volume.name, usageBytes: volume.usageBytes }]
    })
}

function planNetworks(input: {
    readonly now: Date
    readonly minAge: number
    readonly networks: readonly CleanupNetwork[]
    readonly protectedResources: CleanupProtectedResources
    readonly exclusions: readonly string[]
}): CleanupNetworkTarget[] {
    const protectedNames = new Set(input.protectedResources.networkNames)

    return input.networks.flatMap((network) => {
        if (network.containerIds.length > 0) return []
        // A swarm overlay can be attached only on another node; removing it here
        // would break services this node cannot see. Local unused networks only.
        if (network.driver === 'overlay' || network.scope === 'swarm') return []
        if (PROTECTED_NETWORK_NAMES.has(network.name)) return []
        if (hasBuiltInProtectedPrefix(network.name)) return []
        if (isDeployerLabel(network.labels)) return []
        if (protectedNames.has(network.name)) return []
        if (!oldEnough(input.now, network.createdAt, input.minAge)) return []
        if (isExcluded(network.name, input.exclusions)) return []

        return [{ id: network.id, name: network.name }]
    })
}

export function emptyCleanupCounts(): DockerCleanupScopeCounts {
    return {
        images: { planned: 0, removed: 0 },
        containers: { planned: 0, removed: 0 },
        volumes: { planned: 0, removed: 0 },
        networks: { planned: 0, removed: 0 },
        builderCache: { planned: 0, removed: 0 },
    }
}

export function plannedCleanupCounts(
    plan: DockerCleanupPlan
): DockerCleanupScopeCounts {
    return {
        images: { planned: plan.images.length, removed: 0 },
        containers: { planned: plan.containers.length, removed: 0 },
        volumes: { planned: plan.volumes.length, removed: 0 },
        networks: { planned: plan.networks.length, removed: 0 },
        builderCache: { planned: plan.builderCache ? 1 : 0, removed: 0 },
    }
}
