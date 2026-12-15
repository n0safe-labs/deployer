import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import { DB_SERVICES, splitServiceNames, type DbService } from '@deployer/env'
import { nodeDoorFromEnv } from '@deployer/mesh-client'
import {
    ensureNodeAgentContainer,
    isNodeAgentSwarmMode,
    NodeAgentEngineAdapter,
} from '@deployer/node-agent-container'
import type { NodeConfigRow } from '@deployer/node-state'
import {
    orchestratorUpgradePlanContract,
    orchestratorUpgradeStatusSchema,
} from '@deployer/orchestrator-contracts'
import type { OrchestratorServices } from '@deployer/orchestrator-contracts'
import {
    PLATFORM_SERVICE_CATALOG,
    type PlatformServiceName,
} from '@deployer/release'
import { hasServiceMigrations, listServiceMigrations } from '@deployer/schema'
import type {
    DeployedReleaseRow,
    UpgradeServiceRecord,
} from '@deployer/schema/local'
import { EnvService } from '@deployer/shared/config/env/env.module'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { OrchestratorService } from '../orchestrator/orchestrator.service'
import { PlatformServicesService } from '../orchestrator/platform-services.service'
import { ProvisioningService } from '../provisioning/provisioning.service'
import {
    deployedEnvSeed,
    isNoOpTarget,
    mergeDeployedService,
    planServiceTargets,
    type DeployedReleaseState,
    type DeployedService,
    type HasMigrations,
    type MigrationFor,
    type ReleaseImage,
    type ServiceTarget,
} from '../service-release/deployed-release'

import {
    UpgradeConflict,
    UpgradeInternal,
    UpgradeValidation,
    upgradeReason,
    type UpgradeFailure,
} from './upgrade.errors'
import { UpgradeRepository, type UpgradeRunRow } from './upgrade.repository'

import type {
    TierImageOverrides,
    TierVersionOverrides,
} from '../provisioning/services-tier-provisioner/services-tier-provisioner.service'
import type { ServiceDatabaseProvisioner } from '../service-release/service-database'
import type { z } from 'zod/v4'

type OrchestratorUpgradePlan = z.output<typeof orchestratorUpgradePlanContract>
type OrchestratorUpgradeStatus = z.output<
    typeof orchestratorUpgradeStatusSchema
>

type Verdict =
    { readonly ok: true } | { readonly ok: false; readonly reason: string }

type ScheduledServiceName = Exclude<PlatformServiceName, 'orchestrator'>

function nodeAgentRuntimeOptions(): {
    runtimeEnabled: boolean
    runtimeSocketPath?: string
    runtimeVolume?: string
} {
    const runtimeEnabled = ['true', '1'].includes(
        (process.env.NODE_AGENT_RUNTIME_ENABLED ?? '').trim().toLowerCase()
    )
    const runtimeSocketPath =
        process.env.NODE_AGENT_RUNTIME_SOCKET?.trim() ?? undefined
    const runtimeVolume =
        process.env.NODE_AGENT_RUNTIME_VOLUME?.trim() ?? undefined
    return {
        runtimeEnabled,
        ...(runtimeSocketPath === undefined ? {} : { runtimeSocketPath }),
        ...(runtimeVolume === undefined ? {} : { runtimeVolume }),
    }
}

export type UpgradePlanInput = {
    readonly targetVersion?: string
    readonly imageSource?: 'registry' | 'local-build'
    readonly images?: readonly ReleaseImage[]
    readonly currentVersion?: string | null
}

export type UpgradeCoordinatorShape = {
    readonly plan: (
        input: UpgradePlanInput
    ) => Effect.Effect<OrchestratorUpgradePlan, UpgradeFailure>
    readonly begin: (input: {
        readonly planId: string
        readonly backupVerified?: boolean
    }) => Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure>
    readonly apply: (input: {
        readonly operationId: string
    }) => Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure>
    readonly status: () => Effect.Effect<
        OrchestratorUpgradeStatus,
        UpgradeFailure
    >
    readonly rollback: (input: {
        readonly operationId: string
    }) => Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure>
}

/** The names the tier must report running before an upgrade is called successful. */
const TIER_SERVICES = [
    'bff',
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
] as const

const HEALTH_POLL_MS = 2_000
const HEALTH_TIMEOUT_MS = 180_000

const isDbService = (name: PlatformServiceName): name is DbService =>
    DB_SERVICES.some((service) => service === name)

const isScheduledService = (
    name: PlatformServiceName
): name is ScheduledServiceName => name !== 'orchestrator'

const catalogOrder = (name: PlatformServiceName): number => {
    const index = PLATFORM_SERVICE_CATALOG.findIndex(
        (entry) => entry.name === name
    )
    return index === -1 ? PLATFORM_SERVICE_CATALOG.length : index
}

const inCatalogOrder = <T extends { readonly name: PlatformServiceName }>(
    services: readonly T[]
): readonly T[] =>
    [...services].sort(
        (left, right) => catalogOrder(left.name) - catalogOrder(right.name)
    )

/** The latest migration a split service needs; absent for a service with no baseline. */
const latestMigration = (service: PlatformServiceName): string | null => {
    if (!hasServiceMigrations(service)) return null
    const migrations = listServiceMigrations(service)
    return migrations[migrations.length - 1]?.name ?? null
}

const deployedStateOf = (
    row: DeployedReleaseRow | null
): DeployedReleaseState | null =>
    row === null
        ? null
        : {
              releaseVersion: row.releaseVersion,
              // Catalog order, one entry per service: a duplicate or unknown row
              // is stale data, not a reason to fail the control plane.
              services: PLATFORM_SERVICE_CATALOG.flatMap((entry) => {
                  const record = row.servicesJson.find(
                      (service) => service.name === entry.name
                  )
                  return record === undefined
                      ? []
                      : [
                            {
                                name: entry.name,
                                version: record.version,
                                image: record.image,
                            },
                        ]
              }),
          }

const deployedOf = (state: DeployedReleaseState): DeployedService[] => [
    ...state.services,
]

/**
 * What the coordinator writes into `services_json`: the schema's shared record
 * plus the plan's split selection.
 *
 * `upgrade_run` types the column as `UpgradeServiceRecord`, so the flag travels
 * as an intersection and is read back through `splitFlagOf` — a row written by an
 * older orchestrator simply has no flag.
 */
export type PersistedServiceRecord = UpgradeServiceRecord & { split?: boolean }

const splitFlagOf = (record: UpgradeServiceRecord): boolean | undefined =>
    'split' in record && typeof record.split === 'boolean'
        ? record.split
        : undefined

const serviceRecord = (
    service: ServiceTarget,
    split: boolean
): PersistedServiceRecord => ({
    name: service.name,
    version: service.targetVersion,
    image: service.image,
    migration: service.migration,
    split,
})

/** A catalog database owner selected for its own database in this plan. */
const splitOf = (
    name: PlatformServiceName,
    splitServices: ReadonlySet<PlatformServiceName>
): boolean => {
    const entry = PLATFORM_SERVICE_CATALOG.find(
        (service) => service.name === name
    )
    return entry?.database === true && splitServices.has(name)
}

/**
 * The split selection the plan recorded, or null when the row predates the
 * field: only then does the coordinator consult the ambient environment.
 */
const persistedSplitOf = (row: UpgradeRunRow): ReadonlySet<string> | null => {
    if (row.servicesJson === null) return null
    const split = new Set<string>()
    for (const record of row.servicesJson) {
        const flag = splitFlagOf(record)
        if (flag === undefined) return null
        if (flag) split.add(record.name)
    }
    return split
}

const deployedServiceOf = (target: ServiceTarget): DeployedService => ({
    name: target.name,
    version: target.targetVersion,
    image: target.image,
})

/**
 * Pin every scheduled service to what the snapshot currently runs, then
 * replace the one being rolled. After the CLI swap the ambient environment
 * names the TARGET images, so a partial override would roll the whole tier on
 * the first provision call.
 */
const pinOverrides = (
    snapshot: DeployedReleaseState,
    service: DeployedService
): {
    readonly images: TierImageOverrides
    readonly versions: TierVersionOverrides
} => {
    const images: TierImageOverrides = {}
    const versions: TierVersionOverrides = {}
    for (const entry of PLATFORM_SERVICE_CATALOG) {
        const name = entry.name
        if (!isScheduledService(name)) continue
        const current =
            name === service.name
                ? service
                : snapshot.services.find((item) => item.name === name)
        // A snapshot that predates a service leaves that one to the ambient
        // environment; everything it does know is pinned.
        if (current === undefined) continue
        images[name] = current.image
        versions[name] = current.version
    }
    return { images, versions }
}

/** The supplied image map with each resolved service version folded in. */
const imagesWithVersions = (
    images: readonly ReleaseImage[],
    services: readonly ServiceTarget[]
): { key: string; ref: string; version?: string }[] =>
    images.map((image) => {
        const entry = PLATFORM_SERVICE_CATALOG.find(
            (service) => service.imageKey === image.key
        )
        const target = services.find((service) => service.name === entry?.name)
        return target === undefined
            ? { ...image }
            : { ...image, version: target.targetVersion }
    })

/** Old run rows have no `services_json`; derive the plan from the image map. */
const recordsOf = (row: UpgradeRunRow): readonly UpgradeServiceRecord[] => {
    if (row.servicesJson !== null) return row.servicesJson
    return row.imagesJson.flatMap((image) => {
        const entry = PLATFORM_SERVICE_CATALOG.find(
            (service) => service.imageKey === image.key
        )
        if (entry === undefined) return []
        return [
            {
                name: entry.name,
                version: image.version ?? row.targetVersion,
                image: image.ref,
                migration: null,
            },
        ]
    })
}

const targetOf = (
    row: UpgradeRunRow,
    deployed: DeployedReleaseState,
    record: UpgradeServiceRecord
): ServiceTarget | null => {
    const entry = PLATFORM_SERVICE_CATALOG.find(
        (service) => service.name === record.name
    )
    if (entry === undefined) return null
    const current = deployed.services.find(
        (service) => service.name === entry.name
    )
    return {
        name: entry.name,
        currentVersion:
            current?.version ??
            row.previousServicesJson?.find(
                (service) => service.name === entry.name
            )?.version ??
            null,
        currentImage: current?.image ?? null,
        targetVersion: record.version,
        image: record.image,
        migration: record.migration ?? null,
    }
}

const targetsOf = (
    row: UpgradeRunRow,
    deployed: DeployedReleaseState
): readonly ServiceTarget[] =>
    inCatalogOrder(
        recordsOf(row).flatMap((record) => {
            const target = targetOf(row, deployed, record)
            return target === null ? [] : [target]
        })
    )

const servicesOf = (
    row: UpgradeRunRow,
    deployed: DeployedReleaseState | null
): OrchestratorUpgradePlan['services'] =>
    recordsOf(row).map((record) => ({
        name: record.name,
        currentVersion:
            row.previousServicesJson?.find(
                (service) => service.name === record.name
            )?.version ??
            deployed?.services.find((service) => service.name === record.name)
                ?.version ??
            null,
        targetVersion: record.version,
        image: record.image,
        migration: record.migration ?? null,
    }))

const planOf = (
    row: UpgradeRunRow,
    deployed: DeployedReleaseState | null
): OrchestratorUpgradePlan => ({
    planId: row.planId,
    currentVersion: row.currentVersion,
    targetVersion: row.targetVersion,
    imageSource: row.imageSource,
    images: row.imagesJson,
    services: servicesOf(row, deployed),
})

const statusOf = (
    row: UpgradeRunRow,
    fallbackCurrentVersion: string | null,
    deployed: DeployedReleaseState | null
): OrchestratorUpgradeStatus => ({
    status: row.status,
    currentVersion: row.currentVersion ?? fallbackCurrentVersion,
    targetVersion: row.targetVersion,
    operationId: row.operationId,
    detail: row.detail,
    deployedReleaseVersion: deployed?.releaseVersion ?? null,
    deployedServices: deployed === null ? [] : deployedOf(deployed),
})

class UpgradeCoordinatorImpl implements UpgradeCoordinatorShape {
    constructor(
        private readonly repository: UpgradeRepository['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly env: EnvService,
        private readonly docker: DockerEngineShape,
        private readonly orchestrator: OrchestratorService['Service'],
        private readonly provisioning: ProvisioningService['Service'],
        private readonly platform: PlatformServicesService['Service'],
        private readonly serviceDatabase: ServiceDatabaseProvisioner['Service']
    ) {}

    plan(
        input: UpgradePlanInput
    ): Effect.Effect<OrchestratorUpgradePlan, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const targetVersion =
                input.targetVersion ??
                this.env.get('DEPLOYER_RELEASE_VERSION') ??
                null
            if (targetVersion === null || targetVersion.length === 0) {
                return yield* Effect.fail(
                    new UpgradeValidation({
                        code: 'UPGRADE_TARGET_UNKNOWN',
                        reason: 'No target version: pass --version or set DEPLOYER_RELEASE_VERSION.',
                    })
                )
            }

            const imageSource =
                input.imageSource ??
                (this.env.get('DEPLOYER_IMAGE_SOURCE') === 'local-build'
                    ? 'local-build'
                    : 'registry')
            // Never persisted: the seed only describes what the environment
            // already runs, and setup writes the first real row.
            const deployed = yield* this.deployedState()
            // What the node actually records wins over what a caller guessed.
            const currentVersion =
                deployed.releaseVersion ??
                (input.currentVersion !== undefined
                    ? input.currentVersion
                    : (this.env.get('DEPLOYER_VERSION') ?? null))
            const envSeed = deployedEnvSeed()
            const envImages: Partial<Record<PlatformServiceName, string>> = {}
            for (const service of envSeed.services) {
                envImages[service.name] = service.image
            }

            // Catalog order, membership only: the planner rolls the intersection.
            const splitNames = new Set<string>(
                splitServiceNames({ ...process.env })
            )
            const splitServices = new Set<PlatformServiceName>(
                PLATFORM_SERVICE_CATALOG.map((entry) => entry.name).filter(
                    (name) => splitNames.has(name)
                )
            )
            const hasMigrations: HasMigrations = (service) =>
                splitServices.has(service) && hasServiceMigrations(service)
            const migrationFor: MigrationFor = (service) =>
                splitServices.has(service) ? latestMigration(service) : null

            const targets = planServiceTargets({
                targetVersion,
                images: input.images ?? [],
                deployed,
                envImages,
                splitServices,
                hasMigrations,
                migrationFor,
            })
            if (!targets.ok) {
                return yield* Effect.fail(
                    new UpgradeValidation({
                        code: targets.code,
                        reason: targets.reason,
                    })
                )
            }

            const row = yield* this.repository.create({
                planId: `upgrade-${randomUUID()}`,
                operationId: null,
                status: 'planned',
                currentVersion,
                targetVersion,
                imageSource,
                // The run row is the only thing that survives the orchestrator
                // swap, so it carries the resolved services and the snapshot.
                imagesJson: imagesWithVersions(
                    input.images ?? [],
                    targets.services
                ),
                servicesJson: targets.services.map((service) =>
                    serviceRecord(service, splitOf(service.name, splitServices))
                ),
                previousServicesJson: targets.previous.map((service) => ({
                    name: service.name,
                    version: service.version,
                    image: service.image,
                })),
                detail: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            })

            return planOf(row, deployed)
        }).pipe(Effect.withSpan('orchestrator.upgrade.plan'))
    }

    begin(input: {
        readonly planId: string
        readonly backupVerified?: boolean
    }): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.repository.find(input.planId)
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeConflict({
                        code: 'UPGRADE_PLAN_NOT_FOUND',
                        reason: `No upgrade plan '${input.planId}'. Resolve a release first.`,
                    })
                )
            }

            // Retried begin joins the same operation; an operation that already
            // failed is the one case that may be started again.
            const deployed = yield* this.deployedState()
            if (
                existing.operationId !== null &&
                existing.status !== 'failed' &&
                existing.status !== 'rolled_back'
            ) {
                return statusOf(existing, null, deployed)
            }

            const updated = yield* this.repository.update(existing.planId, {
                operationId: `upgrade-op-${randomUUID()}`,
                status:
                    input.backupVerified === true
                        ? 'backup_verified'
                        : 'planned',
                detail: null,
            })
            const row = updated ?? existing

            yield* this.writeSetupState('upgrade_in_progress')
            return statusOf(row, null, deployed)
        }).pipe(Effect.withSpan('orchestrator.upgrade.begin'))
    }

    apply(input: {
        readonly operationId: string
    }): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.repository.findByOperation(
                input.operationId
            )
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeConflict({
                        code: 'UPGRADE_OPERATION_NOT_FOUND',
                        reason: `No upgrade operation '${input.operationId}'.`,
                    })
                )
            }
            const deployed = yield* this.deployedState()
            if (existing.status === 'succeeded') {
                return statusOf(existing, null, deployed)
            }

            const targets = targetsOf(existing, deployed)
            const orchestratorTarget = targets.find(
                (target) => target.name === 'orchestrator'
            )

            // The CLI replaced the orchestrator image under a hold. A process
            // still advertising the old version means the replacement did not
            // take effect, and rolling the tier now would mix two releases. A
            // service-only plan never replaces the orchestrator, so it skips
            // this gate.
            if (orchestratorTarget !== undefined) {
                const runningVersion = this.env.get('DEPLOYER_RELEASE_VERSION')
                if (
                    runningVersion !== undefined &&
                    runningVersion !== orchestratorTarget.targetVersion
                ) {
                    return yield* this.fail(
                        existing,
                        'UPGRADE_ORCHESTRATOR_VERSION_MISMATCH',
                        `This orchestrator runs '${runningVersion}', not the planned '${orchestratorTarget.targetVersion}'.`
                    )
                }
            }

            // Every target image must already be on the engine; pulling inside
            // the request would make a missing artifact look like a slow roll.
            // Unrelated images are not this plan's business.
            const missing = yield* this.missingImages(targets)
            if (missing.length > 0) {
                return yield* this.fail(
                    existing,
                    'UPGRADE_IMAGE_MISSING',
                    `Images are not present on this node: ${missing.join(', ')}.`
                )
            }

            const afterReplace =
                orchestratorTarget === undefined
                    ? existing
                    : ((yield* this.repository.update(existing.planId, {
                          status: 'orchestrator_replaced',
                          detail: 'The orchestrator is running the target release.',
                      })) ?? existing)

            yield* this.repository.update(existing.planId, {
                status: 'tier_rolling',
                detail: 'Converging the tier onto the target images.',
            })

            // Swarm schedules the tier itself; a Compose-owned tier is rolled
            // by the CLI with the same env, so only Swarm needs the provisioner.
            const { mode } = yield* this.orchestrator.status()
            let snapshot = deployed
            const releaseVersion = existing.targetVersion

            if (mode === 'swarm') {
                const selected = yield* this.splitServicesFor(existing)
                for (const target of targets) {
                    // The CLI already replaced the orchestrator; scheduling it
                    // again is impossible and its snapshot is written at the end.
                    if (!isScheduledService(target.name)) continue

                    // A split service owns its database: create it and apply the
                    // declared migration before the new image is scheduled.
                    if (isDbService(target.name) && selected.has(target.name)) {
                        const ensured = yield* this.databaseStep(
                            target.name,
                            'ensure'
                        )
                        if (!ensured.ok) {
                            return yield* this.fail(
                                afterReplace,
                                'UPGRADE_SERVICE_DB_FAILED',
                                `Service '${target.name}' database could not be prepared: ${ensured.reason}`
                            )
                        }
                        const migrated = yield* this.databaseStep(
                            target.name,
                            'migrate'
                        )
                        if (!migrated.ok) {
                            return yield* this.fail(
                                afterReplace,
                                'UPGRADE_SERVICE_MIGRATION_FAILED',
                                `Service '${target.name}' migrations did not apply: ${migrated.reason}`
                            )
                        }
                    }

                    // Already on the target version AND image: nothing to roll,
                    // and nothing new to record.
                    if (isNoOpTarget(target)) continue

                    const overrides = pinOverrides(
                        snapshot,
                        deployedServiceOf(target)
                    )
                    const provisioned = yield* Effect.match(
                        this.provisioning.provision(
                            null,
                            overrides.images,
                            overrides.versions
                        ),
                        {
                            onFailure: (error) => ({
                                ok: false as const,
                                reason: upgradeReason(error),
                            }),
                            onSuccess: () => ({ ok: true as const }),
                        }
                    )
                    if (!provisioned.ok) {
                        return yield* this.fail(
                            afterReplace,
                            'UPGRADE_TIER_FAILED',
                            `Service '${target.name}' did not converge: ${provisioned.reason}`
                        )
                    }

                    const healthy = yield* this.waitForService(target.name)
                    if (!healthy.ok) {
                        return yield* this.fail(
                            afterReplace,
                            'UPGRADE_SERVICE_UNHEALTHY',
                            `Service '${target.name}' did not become healthy: ${healthy.reason}`
                        )
                    }

                    const merged = mergeDeployedService(
                        snapshot,
                        deployedServiceOf(target)
                    )
                    const saved = yield* this.repository.saveDeployedRelease({
                        // A partial rollout still runs the OLD release version;
                        // only the final all-services success moves the release.
                        releaseVersion:
                            merged.releaseVersion ??
                            existing.currentVersion ??
                            releaseVersion,
                        services: merged.services,
                    })
                    if (saved === null) {
                        return yield* this.fail(
                            afterReplace,
                            'UPGRADE_SNAPSHOT_WRITE_FAILED',
                            `The deployed release snapshot could not record service '${target.name}'.`
                        )
                    }
                    snapshot = merged
                }

                // Cross-service reads (postgres_fdw) point at databases the loop
                // above created; converge them before the final snapshot.
                const foreign = yield* this.foreignTablesStep()
                if (!foreign.ok) {
                    return yield* this.fail(
                        afterReplace,
                        'UPGRADE_SERVICE_DB_FDW_FAILED',
                        `Cross-service foreign tables could not be prepared: ${foreign.reason}`
                    )
                }
            } else {
                const selected = yield* this.splitServicesFor(existing)
                for (const target of targets) {
                    if (
                        !isDbService(target.name) ||
                        !selected.has(target.name)
                    ) {
                        continue
                    }
                    const ensured = yield* this.databaseStep(
                        target.name,
                        'ensure'
                    )
                    if (!ensured.ok) {
                        return yield* this.fail(
                            afterReplace,
                            'UPGRADE_SERVICE_DB_FAILED',
                            `Service '${target.name}' database could not be prepared: ${ensured.reason}`
                        )
                    }
                    const migrated = yield* this.databaseStep(
                        target.name,
                        'migrate'
                    )
                    if (!migrated.ok) {
                        return yield* this.fail(
                            afterReplace,
                            'UPGRADE_SERVICE_MIGRATION_FAILED',
                            `Service '${target.name}' migrations did not apply: ${migrated.reason}`
                        )
                    }
                }

                const foreign = yield* this.foreignTablesStep()
                if (!foreign.ok) {
                    return yield* this.fail(
                        afterReplace,
                        'UPGRADE_SERVICE_DB_FDW_FAILED',
                        `Cross-service foreign tables could not be prepared: ${foreign.reason}`
                    )
                }

                const healthy = yield* this.waitForTier()
                if (!healthy.ok) {
                    return yield* this.fail(
                        afterReplace,
                        'UPGRADE_TIER_UNHEALTHY',
                        healthy.reason
                    )
                }

                // Compose owns the images; record the whole snapshot once.
                snapshot = this.snapshotWith(deployed, targets)
                const saved = yield* this.repository.saveDeployedRelease({
                    releaseVersion,
                    services: snapshot.services,
                })
                if (saved === null) {
                    return yield* this.fail(
                        afterReplace,
                        'UPGRADE_SNAPSHOT_WRITE_FAILED',
                        'The deployed release snapshot could not be written.'
                    )
                }
            }

            yield* this.repository.update(existing.planId, {
                status: 'agent_rolling',
                detail: 'The tier is healthy; rolling the node agent.',
            })

            const agent = yield* this.rollAgent()
            if (!agent.ok) {
                return yield* this.fail(
                    afterReplace,
                    'UPGRADE_AGENT_FAILED',
                    agent.reason
                )
            }

            const stamped = yield* this.stampUpgraded(existing.targetVersion)
            if (!stamped) {
                return yield* this.fail(
                    afterReplace,
                    'UPGRADE_STAMP_FAILED',
                    'The tier is healthy but node_config could not record the upgrade.'
                )
            }

            if (mode === 'swarm') {
                // The final snapshot includes the orchestrator the CLI replaced
                // and any target that was already a no-op.
                snapshot = this.snapshotWith(deployed, targets)
                const saved = yield* this.repository.saveDeployedRelease({
                    releaseVersion,
                    services: snapshot.services,
                })
                if (saved === null) {
                    return yield* this.fail(
                        afterReplace,
                        'UPGRADE_SNAPSHOT_WRITE_FAILED',
                        'The deployed release snapshot could not be written.'
                    )
                }
            }

            const succeeded = yield* this.repository.update(existing.planId, {
                status: 'succeeded',
                detail: `Upgrade to ${existing.targetVersion} completed.`,
            })
            return statusOf(
                succeeded ?? afterReplace,
                null,
                yield* this.deployedState()
            )
        }).pipe(Effect.withSpan('orchestrator.upgrade.apply'))
    }

    status(): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const deployed = yield* this.deployedState()
            const deployedFields = {
                deployedReleaseVersion: deployed.releaseVersion,
                deployedServices: deployedOf(deployed),
            }
            const row = yield* this.repository.latest()
            if (row === null) {
                return {
                    status: 'idle' as const,
                    currentVersion: this.env.get('DEPLOYER_VERSION') ?? null,
                    targetVersion: null,
                    operationId: null,
                    detail: null,
                    ...deployedFields,
                }
            }
            return statusOf(
                row,
                this.env.get('DEPLOYER_VERSION') ?? null,
                deployed
            )
        }).pipe(Effect.withSpan('orchestrator.upgrade.status'))
    }

    rollback(input: {
        readonly operationId: string
    }): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.repository.findByOperation(
                input.operationId
            )
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeConflict({
                        code: 'UPGRADE_OPERATION_NOT_FOUND',
                        reason: `No upgrade operation '${input.operationId}'.`,
                    })
                )
            }

            const deployed = yield* this.deployedState()
            const previousTargets: readonly ServiceTarget[] =
                existing.previousServicesJson === null
                    ? []
                    : inCatalogOrder(
                          existing.previousServicesJson.flatMap((record) => {
                              const entry = PLATFORM_SERVICE_CATALOG.find(
                                  (service) => service.name === record.name
                              )
                              return entry === undefined
                                  ? []
                                  : [
                                        {
                                            name: entry.name,
                                            currentVersion: null,
                                            currentImage:
                                                deployed.services.find(
                                                    (service) =>
                                                        service.name ===
                                                        entry.name
                                                )?.image ?? null,
                                            targetVersion: record.version,
                                            image: record.image,
                                            migration: null,
                                        },
                                    ]
                          })
                      )

            let detail: string
            if (previousTargets.length === 0) {
                // Old rows predate the snapshot. The orchestrator is the
                // previous image now, so its env names the previous tier
                // images; converge them back before declaring health.
                const restored = yield* Effect.match(
                    this.provisioning.provision(null),
                    {
                        onFailure: (error) => ({
                            ok: false as const,
                            reason: upgradeReason(error),
                        }),
                        onSuccess: () => ({ ok: true as const }),
                    }
                )
                detail = restored.ok
                    ? `Restored the previous images for ${existing.targetVersion}. No previous service snapshot was recorded; the tier was reconverged from the environment.`
                    : `Restored the previous orchestrator, but the tier did not reconverge: ${restored.reason}. No previous service snapshot was recorded; the tier was reconverged from the environment.`
            } else {
                const previousVersion =
                    existing.currentVersion ?? existing.targetVersion
                const releaseVersion = previousVersion
                const selected = yield* this.splitServicesFor(existing)
                const failures: string[] = []
                let snapshot = deployed

                for (const target of previousTargets) {
                    // The orchestrator is the image already running the
                    // rollback; it is never scheduled by the provisioner.
                    if (!isScheduledService(target.name)) continue

                    // Never reverse a migration: only make sure the service's
                    // own database exists before the previous image returns.
                    if (isDbService(target.name) && selected.has(target.name)) {
                        const ensured = yield* this.databaseStep(
                            target.name,
                            'ensure'
                        )
                        if (!ensured.ok) {
                            failures.push(
                                `service '${target.name}' database could not be prepared: ${ensured.reason}`
                            )
                            continue
                        }
                    }

                    const overrides = pinOverrides(
                        snapshot,
                        deployedServiceOf(target)
                    )
                    const restored = yield* Effect.match(
                        this.provisioning.provision(
                            null,
                            overrides.images,
                            overrides.versions
                        ),
                        {
                            onFailure: (error) => ({
                                ok: false as const,
                                reason: upgradeReason(error),
                            }),
                            onSuccess: () => ({ ok: true as const }),
                        }
                    )
                    if (!restored.ok) {
                        failures.push(
                            `service '${target.name}' did not converge: ${restored.reason}`
                        )
                        continue
                    }

                    const healthy = yield* this.waitForService(target.name)
                    if (!healthy.ok) {
                        failures.push(
                            `service '${target.name}' did not become healthy: ${healthy.reason}`
                        )
                        continue
                    }

                    const merged = mergeDeployedService(
                        snapshot,
                        deployedServiceOf(target)
                    )
                    const saved = yield* this.repository.saveDeployedRelease({
                        // The release only moves back at the final write; each
                        // restored service keeps the release it is leaving.
                        releaseVersion:
                            merged.releaseVersion ?? existing.targetVersion,
                        services: merged.services,
                    })
                    if (saved === null) {
                        failures.push(
                            `service '${target.name}' could not be recorded in the deployed snapshot`
                        )
                        continue
                    }
                    snapshot = merged
                }

                // Same convergence in reverse: the restored images read the
                // same shared tables, so their foreign servers must exist.
                const foreign = yield* this.foreignTablesStep()
                if (!foreign.ok)
                    failures.push(
                        `cross-service foreign tables could not be prepared: ${foreign.reason}`
                    )

                // The final snapshot also carries services the loop skipped
                // (the orchestrator) and any that were already previous.
                if (failures.length === 0) {
                    snapshot = this.snapshotWith(deployed, previousTargets)
                    const saved = yield* this.repository.saveDeployedRelease({
                        releaseVersion,
                        services: snapshot.services,
                    })
                    if (saved === null) {
                        failures.push(
                            'the deployed snapshot could not be restored'
                        )
                    }
                }

                detail =
                    failures.length === 0
                        ? `Restored the previous release (${previousVersion}). DB migrations are forward-only and were not reversed.`
                        : `Restored the previous release (${previousVersion}) with failures: ${failures.join('; ')}. DB migrations are forward-only and were not reversed.`
            }

            yield* this.writeSetupState('setup_done')
            const updated = yield* this.repository.update(existing.planId, {
                status: 'rolled_back',
                detail,
            })
            return statusOf(
                updated ?? existing,
                null,
                yield* this.deployedState()
            )
        }).pipe(Effect.withSpan('orchestrator.upgrade.rollback'))
    }

    private missingImages(
        targets: readonly ServiceTarget[]
    ): Effect.Effect<string[], UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const missing: string[] = []
            const checked = new Set<string>()
            for (const target of targets) {
                if (checked.has(target.image)) continue
                checked.add(target.image)
                const present = yield* this.docker.images
                    .exists(target.image)
                    .pipe(Effect.catch(() => Effect.succeed(false)))
                if (!present) missing.push(target.image)
            }
            return missing
        })
    }

    /**
     * The split selection the plan recorded. Only a row that predates the
     * `split` field falls back to the ambient environment, because a rollout
     * must not be re-decided by an env change after it was planned.
     */
    private splitServicesFor(
        row: UpgradeRunRow
    ): Effect.Effect<ReadonlySet<string>, UpgradeFailure> {
        const persisted = persistedSplitOf(row)
        return persisted === null
            ? this.selectedDatabases()
            : Effect.succeed(persisted)
    }

    private selectedDatabases(): Effect.Effect<
        ReadonlySet<string>,
        UpgradeFailure
    > {
        return Effect.gen({ self: this }, function* () {
            const selected = yield* this.serviceDatabase.selected().pipe(
                Effect.mapError(
                    (error) =>
                        new UpgradeInternal({
                            code: 'UPGRADE_SERVICE_DB_FAILED',
                            reason: upgradeReason(error),
                        })
                )
            )
            return new Set<string>(selected)
        })
    }

    private databaseStep(
        service: DbService,
        step: 'ensure' | 'migrate'
    ): Effect.Effect<Verdict, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            return yield* Effect.match(
                step === 'ensure'
                    ? this.serviceDatabase.ensure(service)
                    : this.serviceDatabase.migrate(service),
                {
                    onFailure: (error) => ({
                        ok: false as const,
                        reason: upgradeReason(error),
                    }),
                    onSuccess: () => ({ ok: true as const }),
                }
            )
        })
    }

    /** Cross-service reads: converge `postgres_fdw` for every split service. */
    private foreignTablesStep(): Effect.Effect<Verdict, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            return yield* Effect.match(this.serviceDatabase.foreignTables(), {
                onFailure: (error) => ({
                    ok: false as const,
                    reason: upgradeReason(error),
                }),
                onSuccess: () => ({ ok: true as const }),
            })
        })
    }

    private snapshotWith(
        deployed: DeployedReleaseState,
        targets: readonly ServiceTarget[]
    ): DeployedReleaseState {
        let snapshot = deployed
        for (const target of targets) {
            snapshot = mergeDeployedService(snapshot, deployedServiceOf(target))
        }
        return snapshot
    }

    /** Poll the engine this orchestrator mounts until every tier service reports its desired replicas running. */
    private waitForTier(): Effect.Effect<Verdict, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const { mode } = yield* this.orchestrator.status()
            const deadline = Date.now() + HEALTH_TIMEOUT_MS

            let lastReason =
                'The tier did not report health before the timeout.'
            while (Date.now() < deadline) {
                const services = yield* this.platform.read(mode)
                const verdict = tierVerdict(services)
                if (verdict.ok) return verdict
                lastReason = verdict.reason
                yield* Effect.sleep(HEALTH_POLL_MS)
            }
            return { ok: false as const, reason: lastReason }
        })
    }

    /** Poll the engine until ONE service reports its desired replicas running. */
    private waitForService(
        name: string
    ): Effect.Effect<Verdict, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const { mode } = yield* this.orchestrator.status()
            const deadline = Date.now() + HEALTH_TIMEOUT_MS

            let lastReason = `Service '${name}' did not report health before the timeout.`
            while (Date.now() < deadline) {
                const services = yield* this.platform.read(mode)
                const verdict = serviceVerdict(services, name)
                if (verdict.ok) return verdict
                lastReason = verdict.reason
                yield* Effect.sleep(HEALTH_POLL_MS)
            }
            return { ok: false as const, reason: lastReason }
        })
    }

    /**
     * The release this node runs: the row when setup or a previous upgrade
     * recorded one, otherwise the env the process was started with. The seed is
     * never written — only a successful apply/setup records a release.
     */
    private deployedState(): Effect.Effect<DeployedReleaseState> {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.repository.deployedRelease()
            return deployedStateOf(row) ?? deployedEnvSeed()
        })
    }

    private fail(
        row: UpgradeRunRow,
        code: string,
        reason: string
    ): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const deployed = yield* this.deployedState()
            yield* this.repository.update(row.planId, {
                status: 'failed',
                detail: `${code}: ${reason}`,
            })
            yield* this.writeSetupState('upgrade_failed').pipe(
                Effect.catch(() => Effect.void)
            )
            return {
                status: 'failed' as const,
                currentVersion: row.currentVersion,
                targetVersion: row.targetVersion,
                operationId: row.operationId,
                detail: `${code}: ${reason}`,
                deployedReleaseVersion: deployed.releaseVersion,
                deployedServices: deployedOf(deployed),
            }
        })
    }

    /**
     * The agent is Swarm-managed or a host container. In Swarm mode the task
     * already carries the new image, so the gate is its node door; the host
     * container is converged by the agent package, which replaces it only when
     * the image or spec actually differs.
     */
    private rollAgent(): Effect.Effect<Verdict, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            if (isNodeAgentSwarmMode(this.env.get('NODE_AGENT_SWARM_MODE'))) {
                const status = yield* Effect.promise(() =>
                    nodeDoorFromEnv(this.env).status()
                )
                return status === null
                    ? {
                          ok: false as const,
                          reason: 'The Swarm-managed node agent did not answer its node door after the roll.',
                      }
                    : { ok: true as const }
            }

            const image = this.env.get('NODE_AGENT_IMAGE')
            if (image.length === 0) return { ok: true as const }

            const outcome = yield* Effect.match(
                Effect.tryPromise({
                    try: (signal) => {
                        signal.throwIfAborted()
                        const result = await(
                            ensureNodeAgentContainer(
                                new NodeAgentEngineAdapter(this.docker),
                                { image, ...nodeAgentRuntimeOptions() }
                            )
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    catch: upgradeReason,
                }),
                {
                    onFailure: (reason) => ({
                        ok: false as const,
                        reason: `The node agent did not roll: ${reason}`,
                    }),
                    onSuccess: () => ({ ok: true as const }),
                }
            )
            return outcome
        })
    }

    private stampUpgraded(
        targetVersion: string
    ): Effect.Effect<boolean, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.nodeConfig
                .find()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (existing === null) {
                return false
            }
            const written = yield* this.nodeConfig
                .upsert({
                    ...withoutId(existing),
                    setupState: 'setup_done',
                    upgradedAtVersion: targetVersion,
                })
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (row) => row,
                    })
                )
            return written !== null
        })
    }

    private writeSetupState(
        setupState: 'setup_done' | 'upgrade_in_progress' | 'upgrade_failed'
    ): Effect.Effect<void, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.nodeConfig
                .find()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeInternal({
                        code: 'UPGRADE_NODE_CONFIG_MISSING',
                        reason: 'node_config has no row; the node was never configured.',
                    })
                )
            }
            yield* this.nodeConfig
                .upsert({ ...withoutId(existing), setupState })
                .pipe(
                    Effect.mapError(
                        (error) =>
                            new UpgradeInternal({
                                code: 'UPGRADE_NODE_CONFIG_WRITE_FAILED',
                                reason: upgradeReason(error),
                            })
                    )
                )
        })
    }
}

/** The row's id is generated by the table; upsert takes the rest. */
function withoutId(row: NodeConfigRow): Omit<NodeConfigRow, 'id'> {
    const { id: _id, ...rest } = row
    return rest
}

function serviceVerdict(services: OrchestratorServices, name: string): Verdict {
    if (services.notChecked.length > 0) {
        return {
            ok: false,
            reason: `The engine or swarm did not answer (${services.notChecked.join(', ')}).`,
        }
    }
    const service = services.services.find((entry) => entry.name === name)
    if (service === undefined) {
        return {
            ok: false,
            reason: `Service '${name}' is not in the catalog.`,
        }
    }
    if (services.mode === 'swarm') {
        const desired = service.desiredReplicas ?? 0
        const running = service.runningReplicas ?? 0
        if (desired === 0 || running < desired) {
            return {
                ok: false,
                reason: `Service '${name}' has ${String(running)}/${String(desired)} replicas.`,
            }
        }
        return { ok: true }
    }
    const running = service.processes.filter(
        (process) =>
            process.state === 'running' && process.health !== 'unhealthy'
    )
    if (running.length === 0) {
        return {
            ok: false,
            reason: `Service '${name}' has no running replica.`,
        }
    }
    return { ok: true }
}

function tierVerdict(services: OrchestratorServices): Verdict {
    for (const name of TIER_SERVICES) {
        const verdict = serviceVerdict(services, name)
        if (!verdict.ok) return verdict
    }
    return { ok: true }
}

export class UpgradeCoordinator extends Context.Service<
    UpgradeCoordinator,
    UpgradeCoordinatorShape
>()('orchestrator/UpgradeCoordinator') {
    static readonly live = UpgradeCoordinatorImpl
}
