import {
    PLATFORM_IMAGE_KEYS,
    PLATFORM_SERVICE_CATALOG,
    PLATFORM_SERVICE_ROLLOUT,
    compareSemver,
    parseSemver,
} from '@deployer/release'
import type { PlatformServiceName } from '@deployer/release'

/**
 * The deployed release and the plan that moves it, as values.
 *
 * Pure on purpose: the coordinator reads the environment and the local database,
 * then calls these functions, so every rule here is testable without Docker, a
 * database or a process. Nothing throws; a refusal is a discriminated union the
 * caller turns into an `UpgradeValidation`.
 */

export type DeployedService = {
    readonly name: PlatformServiceName
    readonly version: string
    readonly image: string
}

export type DeployedReleaseState = {
    readonly releaseVersion: string | null
    readonly services: readonly DeployedService[]
}

export type ServiceTarget = {
    readonly name: PlatformServiceName
    readonly currentVersion: string | null
    readonly currentImage: string | null
    readonly targetVersion: string
    readonly image: string
    readonly migration: string | null
}

export type ReleaseImage = {
    readonly key: string
    readonly ref: string
    readonly version?: string
}

/** What a plan refuses with; the CLI maps the code, not the prose. */
export type PlanFailureCode =
    | 'UPGRADE_IMAGE_UNKNOWN'
    | 'UPGRADE_IMAGE_DUPLICATE'
    | 'UPGRADE_IMAGE_MISSING'
    | 'UPGRADE_VERSION_INVALID'
    | 'UPGRADE_VERSION_DOWNGRADE'
    | 'UPGRADE_SERVICE_MIGRATION_MISSING'

export type PlanFailure = {
    readonly ok: false
    readonly code: PlanFailureCode
    readonly reason: string
}

export type PlanTargetsResult =
    | {
          readonly ok: true
          readonly services: ServiceTarget[]
          readonly previous: DeployedService[]
          readonly releaseVersion: string
      }
    | PlanFailure

export type HasMigrations = (service: PlatformServiceName) => boolean
export type MigrationFor = (service: PlatformServiceName) => string | null

export type PlanServiceTargetsInput = {
    readonly targetVersion: string
    readonly images: readonly ReleaseImage[]
    readonly deployed: DeployedReleaseState
    /** Images the running process was started with, for the legacy env-only node. */
    readonly envImages: Readonly<Partial<Record<PlatformServiceName, string>>>
    /** Services configured for their own database; every database owner is mandatory split. */
    readonly splitServices: ReadonlySet<PlatformServiceName>
    readonly hasMigrations: HasMigrations
    readonly migrationFor: MigrationFor
}

export type SeedDeployedReleaseInput = {
    readonly releaseVersion: string | null
    readonly versions: Readonly<Partial<Record<PlatformServiceName, string>>>
    readonly images: Readonly<Partial<Record<PlatformServiceName, string>>>
    readonly fallbackVersion?: string | null
}

/** The per-service image variable: the BFF and standalone workers are the exceptions to the `SVC` prefix. */
export const serviceImageEnv = (name: PlatformServiceName): string =>
    name === 'bff'
        ? 'DEPLOYER_BFF_IMAGE'
        : name.endsWith('-worker')
          ? `DEPLOYER_WORKER_${name.slice(0, -'-worker'.length).toUpperCase()}_IMAGE`
          : `DEPLOYER_SVC_${name.toUpperCase()}_IMAGE`

const catalogOrder = (name: PlatformServiceName): number =>
    PLATFORM_SERVICE_ROLLOUT.indexOf(name)

const inCatalogOrder = <T extends { readonly name: PlatformServiceName }>(
    services: readonly T[]
): T[] =>
    [...services].sort(
        (left, right) => catalogOrder(left.name) - catalogOrder(right.name)
    )

const failure = (code: PlanFailureCode, reason: string): PlanFailure => ({
    ok: false,
    code,
    reason,
})

const trimToNull = (value: string | null | undefined): string | null => {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

/**
 * Index the supplied images, refusing a key that is not a platform image and a
 * repeated key. The release manifest carries all `PLATFORM_IMAGE_KEYS`; only the
 * service ones are planned here, the rest (web, doc, setup, …) are validated and
 * then ignored by the catalog loop.
 */
const indexImages = (
    images: readonly ReleaseImage[]
):
    | { readonly ok: true; readonly byKey: ReadonlyMap<string, ReleaseImage> }
    | PlanFailure => {
    const knownKeys = new Set<string>(PLATFORM_IMAGE_KEYS)
    const byKey = new Map<string, ReleaseImage>()
    for (const image of images) {
        if (!knownKeys.has(image.key)) {
            return failure(
                'UPGRADE_IMAGE_UNKNOWN',
                `Image '${image.key}' is not a platform image key.`
            )
        }
        if (byKey.has(image.key)) {
            return failure(
                'UPGRADE_IMAGE_DUPLICATE',
                `Image '${image.key}' is listed more than once.`
            )
        }
        if (trimToNull(image.ref) === null) {
            return failure(
                'UPGRADE_IMAGE_MISSING',
                `Image '${image.key}' has an empty container image reference.`
            )
        }
        byKey.set(image.key, image)
    }
    return { ok: true, byKey }
}

/**
 * Resolve the services a plan moves.
 *
 * Supplied images MERGE over the current deployed snapshot: a supplied service
 * takes the image's ref and version (or the plan version when the image names
 * none); an unmentioned service keeps what it runs. Without any supplied image
 * the plan is a whole-tier upgrade of every resolvable service to the plan
 * version, reusing the image each one already has.
 *
 * A service is returned only when it actually changes. The whole deployed set is
 * still returned as `previous`, because that snapshot is what a rollback needs.
 */
export const planServiceTargets = (
    input: PlanServiceTargetsInput
): PlanTargetsResult => {
    const indexed = indexImages(input.images)
    if (!indexed.ok) return indexed

    const suppliedMode = input.images.length > 0
    const services: ServiceTarget[] = []
    for (const entry of PLATFORM_SERVICE_CATALOG) {
        const supplied = indexed.byKey.get(entry.imageKey)
        // With a manifest supplied, an unmentioned service simply keeps what it
        // runs: the plan never erases or upgrades it by accident.
        if (supplied === undefined && suppliedMode) continue

        const deployed = input.deployed.services.find(
            (service) => service.name === entry.name
        )
        const currentVersion = deployed?.version ?? null
        const currentImage =
            trimToNull(deployed?.image) ??
            trimToNull(input.envImages[entry.name])
        const targetImage =
            supplied === undefined ? currentImage : trimToNull(supplied.ref)
        const targetVersion =
            (supplied === undefined
                ? null
                : trimToNull(supplied.version)) ?? input.targetVersion

        // Without a supplied image a service must already have an image to reuse.
        if (targetImage === null) continue

        if (parseSemver(targetVersion) === null) {
            return failure(
                'UPGRADE_VERSION_INVALID',
                `Service '${entry.name}' has target version '${targetVersion}', which is not semver.`
            )
        }

        if (
            currentVersion === targetVersion &&
            currentImage === targetImage
        )
            continue

        if (
            currentVersion !== null &&
            parseSemver(currentVersion) !== null &&
            compareSemver(targetVersion, currentVersion) < 0
        ) {
            return failure(
                'UPGRADE_VERSION_DOWNGRADE',
                `Service '${entry.name}' would go from ${currentVersion} to ${targetVersion}.`
            )
        }

        // Only a changed service that owns a database runs its migrations;
        // every database owner (including the BFF) is mandatory split.
        let migration: string | null = null
        if (entry.database && input.splitServices.has(entry.name)) {
            if (!input.hasMigrations(entry.name)) {
                return failure(
                    'UPGRADE_SERVICE_MIGRATION_MISSING',
                    `Service '${entry.name}' owns a database but has no committed migrations.`
                )
            }
            migration = input.migrationFor(entry.name)
        }

        services.push({
            name: entry.name,
            currentVersion,
            currentImage,
            targetVersion,
            image: targetImage,
            migration,
        })
    }

    return {
        ok: true,
        services,
        previous: inCatalogOrder(input.deployed.services),
        releaseVersion: input.targetVersion,
    }
}

/** Apply may skip a target it is already running. Same version AND same image, so a rebuilt image still rolls. */
export const isNoOpTarget = (target: ServiceTarget): boolean =>
    target.currentVersion === target.targetVersion &&
    target.currentImage === target.image

/**
 * Build the deployed snapshot from what the environment names: a service is
 * included only when it has both an image and a version (its own or the release's).
 */
export const seedDeployedRelease = (
    input: SeedDeployedReleaseInput
): DeployedReleaseState => {
    const releaseVersion = trimToNull(input.releaseVersion)
    const fallbackVersion = trimToNull(input.fallbackVersion) ?? releaseVersion
    const services: DeployedService[] = []
    for (const entry of PLATFORM_SERVICE_CATALOG) {
        const image = trimToNull(input.images[entry.name])
        const version =
            trimToNull(input.versions[entry.name]) ?? fallbackVersion
        if (image === null || version === null) continue
        services.push({ name: entry.name, version, image })
    }
    return { releaseVersion, services }
}

/** One service changed, the rest kept, in rollout order and without duplicates. */
export const mergeDeployedService = (
    current: DeployedReleaseState,
    update: DeployedService
): DeployedReleaseState => ({
    releaseVersion: current.releaseVersion,
    services: inCatalogOrder([
        ...current.services.filter((service) => service.name !== update.name),
        update,
    ]),
})

/** The env variables the tier already runs with, by catalog entry. */
export const deployedEnvSeed = (): DeployedReleaseState => {
    const env = process.env
    const versions: Partial<Record<PlatformServiceName, string>> = {}
    const images: Partial<Record<PlatformServiceName, string>> = {}
    for (const entry of PLATFORM_SERVICE_CATALOG) {
        const version = env[entry.versionEnv]
        if (version !== undefined) versions[entry.name] = version

        const image = env[serviceImageEnv(entry.name)]
        if (image !== undefined) images[entry.name] = image
    }
    const releaseVersion =
        env.DEPLOYER_RELEASE_VERSION ?? env.DEPLOYER_VERSION ?? null
    return seedDeployedRelease({
        releaseVersion,
        versions,
        images,
        fallbackVersion: releaseVersion,
    })
}
