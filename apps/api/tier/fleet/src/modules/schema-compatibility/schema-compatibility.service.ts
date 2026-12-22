import { Clock, Context, Effect } from 'effect'

import type {
    SchemaCompatibilityConsensusInput,
    SchemaCompatibilityConsensusState,
    SchemaCompatibilityJoinInput,
    SchemaCompatibilityMatrixQuery,
    SchemaCompatibilityMatrixResult,
    SchemaCompatibilityNodeVersion,
    SchemaCompatibilityReadinessInput,
    SchemaCompatibilityReadinessResult,
    SchemaCompatibilityReportInput,
    SchemaCompatibilityStatusResult,
    SchemaCompatibilityUpgradeInput,
    SchemaCompatibilityVerdict,
} from '@deployer/fleet-contracts/modules/schema-compatibility/schemas'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import {
    SchemaCompatibilityConflict,
    SchemaCompatibilityRefused,
    SchemaCompatibilityValidation,
} from './schema-compatibility.errors'
import {
    SchemaCompatibilityRepository,
    type ClusterMigrationStateRow,
    type NodeSchemaVersionRow,
} from './schema-compatibility.repository'
import {
    MIGRATION_COMPATIBILITY_MANUAL_PATH,
    SCHEMA_INCOMPATIBLE,
    SCHEMA_STATE_UNKNOWN,
    buildCompatibilityMatrix,
    compareSchemaVersions,
    compareSemverLoose,
    evaluateSchemaCompatibility,
} from './schema-compatibility.rules'

type ServiceEnv = SchemaCompatibilityRepository | FleetDb | DatabasePort

export type SchemaCompatibilityServiceShape = {
    readonly reportNodeSchemaVersion: (
        input: SchemaCompatibilityReportInput
    ) => Effect.Effect<
        SchemaCompatibilityNodeVersion,
        SchemaCompatibilityValidation | StorageFailure,
        ServiceEnv
    >
    readonly recomputeConsensus: (
        input: SchemaCompatibilityConsensusInput
    ) => Effect.Effect<
        SchemaCompatibilityConsensusState,
        | SchemaCompatibilityRefused
        | SchemaCompatibilityConflict
        | SchemaCompatibilityValidation
        | StorageFailure,
        ServiceEnv
    >
    readonly checkJoin: (
        input: SchemaCompatibilityJoinInput
    ) => Effect.Effect<
        SchemaCompatibilityVerdict,
        SchemaCompatibilityRefused | StorageFailure,
        ServiceEnv
    >
    readonly checkReadiness: (
        input: SchemaCompatibilityReadinessInput
    ) => Effect.Effect<
        SchemaCompatibilityReadinessResult,
        SchemaCompatibilityRefused | StorageFailure,
        ServiceEnv
    >
    readonly checkUpgrade: (
        input: SchemaCompatibilityUpgradeInput
    ) => Effect.Effect<
        SchemaCompatibilityVerdict,
        SchemaCompatibilityRefused | StorageFailure,
        ServiceEnv
    >
    readonly matrix: (
        query?: SchemaCompatibilityMatrixQuery
    ) => Effect.Effect<
        SchemaCompatibilityMatrixResult,
        StorageFailure,
        ServiceEnv
    >
    readonly status: () => Effect.Effect<
        SchemaCompatibilityStatusResult,
        StorageFailure,
        ServiceEnv
    >
}

function toIso(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function toNodeView(row: NodeSchemaVersionRow): SchemaCompatibilityNodeVersion {
    return {
        nodeId: row.nodeId,
        schemaVersion: row.schemaVersion,
        appliedMigrations: [...row.appliedMigrations],
        appVersion: row.appVersion,
        lastVerification: toIso(row.lastVerification),
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
    }
}

function toConsensusView(
    row: ClusterMigrationStateRow
): SchemaCompatibilityConsensusState {
    return {
        clusterSchemaVersion: row.clusterSchemaVersion,
        requiredAppVersion: row.requiredAppVersion,
        consensusNodeIds: [...row.consensusNodeIds],
        recordVersion: row.recordVersion,
        lastConsensusAt: toIso(row.lastConsensusAt),
        updatedAt: toIso(row.updatedAt),
    }
}

function toStringList(value: readonly string[] | undefined): string[] | null {
    if (!Array.isArray(value)) return null
    const result: string[] = []
    for (const entry of value) {
        if (typeof entry !== 'string') return null
        const trimmed = entry.trim()
        if (trimmed.length === 0) return null
        result.push(trimmed)
    }
    return result
}

/**
 * Pick `requiredAppVersion` by this documented rule:
 * 1. caller-provided `requiredAppVersion` when non-empty;
 * 2. otherwise the persisted cluster state's `requiredAppVersion`;
 * 3. otherwise the highest active node `appVersion`, defaulting to `0.0.0`.
 */
function resolveRequiredAppVersion(
    provided: string | undefined,
    existing: ClusterMigrationStateRow | null,
    participating: readonly NodeSchemaVersionRow[]
): string | null {
    if (provided !== undefined && provided.trim().length > 0) {
        const value = provided.trim()
        return compareSemverLoose(value, value) === null ? null : value
    }
    if (existing !== null) {
        const value = existing.requiredAppVersion.trim()
        return compareSemverLoose(value, value) === null ? null : value
    }
    let maxVersion = '0.0.0'
    for (const row of participating) {
        const value = row.appVersion.trim()
        if (compareSemverLoose(value, value) === null) return null
        const cmp = compareSemverLoose(value, maxVersion)
        if (cmp !== null && cmp > 0) maxVersion = value
    }
    return maxVersion
}

function consensusSchemaVersion(
    participating: readonly NodeSchemaVersionRow[]
):
    | {
          readonly ok: true
          readonly schemaVersion: string
      }
    | {
          readonly ok: false
          readonly code:
              typeof SCHEMA_STATE_UNKNOWN | typeof SCHEMA_INCOMPATIBLE
          readonly reason: string
      } {
    const first = participating[0]
    if (first === undefined) {
        return {
            ok: false,
            code: SCHEMA_STATE_UNKNOWN,
            reason: 'No schema_version rows are available for consensus.',
        }
    }

    if (
        participating.every((row) => row.schemaVersion === first.schemaVersion)
    ) {
        if (
            compareSchemaVersions(first.schemaVersion, first.schemaVersion) ===
            null
        ) {
            return {
                ok: false,
                code: SCHEMA_STATE_UNKNOWN,
                reason: `Persisted schema version '${first.schemaVersion}' has no parseable migration timestamp prefix.`,
            }
        }
        return { ok: true, schemaVersion: first.schemaVersion }
    }

    const migrationSets: Set<string>[] = []
    const allMigrations = new Set<string>()
    for (const row of participating) {
        const set = new Set<string>()
        for (const migration of row.appliedMigrations) {
            if (
                typeof migration !== 'string' ||
                migration.trim().length === 0
            ) {
                return {
                    ok: false,
                    code: SCHEMA_INCOMPATIBLE,
                    reason: `Node '${row.nodeId}' has an empty applied migration entry.`,
                }
            }
            const value = migration.trim()
            if (compareSchemaVersions(value, value) === null) {
                return {
                    ok: false,
                    code: SCHEMA_INCOMPATIBLE,
                    reason: `Node '${row.nodeId}' applied migration '${value}' without a parseable 14-digit timestamp prefix.`,
                }
            }
            set.add(value)
            allMigrations.add(value)
        }
        migrationSets.push(set)
    }

    const ordered = [...allMigrations].sort(
        (a, b) => compareSchemaVersions(a, b) ?? 0
    )
    const common = ordered.filter((migration) =>
        migrationSets.every((set) => set.has(migration))
    )
    const latestCommon = common.at(-1)
    if (latestCommon === undefined) {
        return {
            ok: false,
            code: SCHEMA_INCOMPATIBLE,
            reason: 'Active nodes have no common applied migration; consensus cannot be established.',
        }
    }
    return { ok: true, schemaVersion: latestCommon }
}

class SchemaCompatibilityServiceImpl implements SchemaCompatibilityServiceShape {
    reportNodeSchemaVersion(
        input: SchemaCompatibilityReportInput
    ): ReturnType<SchemaCompatibilityServiceShape['reportNodeSchemaVersion']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const nodeId = input.nodeId.trim()
            if (nodeId.length === 0) {
                return yield* Effect.fail(
                    new SchemaCompatibilityValidation({
                        field: 'nodeId',
                        reason: 'nodeId must be non-empty.',
                    })
                )
            }
            const schemaVersionValue = input.schemaVersion.trim()
            if (schemaVersionValue.length === 0) {
                return yield* Effect.fail(
                    new SchemaCompatibilityValidation({
                        field: 'schemaVersion',
                        reason: 'schemaVersion must be non-empty.',
                    })
                )
            }
            const appVersion = input.appVersion.trim()
            if (appVersion.length === 0) {
                return yield* Effect.fail(
                    new SchemaCompatibilityValidation({
                        field: 'appVersion',
                        reason: 'appVersion must be non-empty.',
                    })
                )
            }
            const appliedMigrations = toStringList(input.appliedMigrations)
            if (appliedMigrations === null) {
                return yield* Effect.fail(
                    new SchemaCompatibilityValidation({
                        field: 'appliedMigrations',
                        reason: 'appliedMigrations must contain non-empty migration names.',
                    })
                )
            }
            const nowMs = yield* Clock.currentTimeMillis
            const row = yield* repo.upsertNodeSchemaVersion({
                nodeId,
                schemaVersion: schemaVersionValue,
                appliedMigrations,
                appVersion,
                verifiedAt: new Date(nowMs).toISOString(),
            })
            return toNodeView(row)
        })
    }

    recomputeConsensus(
        input: SchemaCompatibilityConsensusInput
    ): ReturnType<SchemaCompatibilityServiceShape['recomputeConsensus']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const activeNodeIds = [
                ...new Set(input.activeNodeIds.map((id) => id.trim())),
            ].filter((id) => id.length > 0)
            if (activeNodeIds.length === 0) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: SCHEMA_STATE_UNKNOWN,
                        reason: 'No active nodes were supplied; schema consensus cannot be computed.',
                        dependency: 'active-node-set',
                        manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
                    })
                )
            }

            const existing = yield* repo.readClusterMigrationState()
            const allRows = yield* repo.listNodeSchemaVersions()
            const byNodeId = new Map(allRows.map((row) => [row.nodeId, row]))
            const participating: NodeSchemaVersionRow[] = []
            const missing: string[] = []
            for (const nodeId of activeNodeIds) {
                const row = byNodeId.get(nodeId)
                if (row === undefined) missing.push(nodeId)
                else participating.push(row)
            }
            if (missing.length > 0) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: SCHEMA_STATE_UNKNOWN,
                        reason: `Missing schema_version row(s) for active node(s): ${missing.join(', ')}. Consensus was not fabricated.`,
                        dependency: 'schema-version-writer',
                        manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
                    })
                )
            }

            const consensus = consensusSchemaVersion(participating)
            if (!consensus.ok) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: consensus.code,
                        reason: consensus.reason,
                        dependency: 'schema-version-writer',
                        manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
                    })
                )
            }

            const requiredAppVersion = resolveRequiredAppVersion(
                input.requiredAppVersion,
                existing,
                participating
            )
            if (requiredAppVersion === null) {
                return yield* Effect.fail(
                    new SchemaCompatibilityValidation({
                        field: 'requiredAppVersion',
                        reason: 'requiredAppVersion and node app versions must be parseable semver.',
                    })
                )
            }

            const nowMs = yield* Clock.currentTimeMillis
            const expectedRecordVersion = existing?.recordVersion ?? null
            const written = yield* repo.writeClusterMigrationState({
                clusterSchemaVersion: consensus.schemaVersion,
                requiredAppVersion,
                consensusNodeIds: activeNodeIds,
                expectedRecordVersion,
                now: new Date(nowMs).toISOString(),
            })
            if (written === null) {
                return yield* Effect.fail(
                    new SchemaCompatibilityConflict({
                        code: 'SchemaConsensusConflict',
                        reason: 'Cluster migration state changed concurrently; reload and retry.',
                        expectedRecordVersion,
                    })
                )
            }
            return toConsensusView(written)
        })
    }

    checkJoin(
        input: SchemaCompatibilityJoinInput
    ): ReturnType<SchemaCompatibilityServiceShape['checkJoin']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const state = yield* repo.readClusterMigrationState()
            const verdict = evaluateSchemaCompatibility({
                localSchemaVersion: input.localSchemaVersion,
                clusterSchemaVersion: state?.clusterSchemaVersion ?? null,
                appVersion: input.appVersion,
                requiredAppVersion: state?.requiredAppVersion ?? null,
                mode: 'join',
                allowNMinusOne: input.allowNMinusOne,
                previousSchemaVersion: input.previousSchemaVersion,
            })
            if (!verdict.compatible) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: verdict.code,
                        reason: verdict.reason,
                        dependency: verdict.dependency,
                        manualPath: verdict.manualPath,
                    })
                )
            }
            return verdict
        })
    }

    checkReadiness(
        input: SchemaCompatibilityReadinessInput
    ): ReturnType<SchemaCompatibilityServiceShape['checkReadiness']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const row = yield* repo.findNodeSchemaVersion(input.nodeId)
            if (row === null) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: SCHEMA_STATE_UNKNOWN,
                        reason: `No persisted schema_version row exists for node '${input.nodeId}'; readiness cannot be verified.`,
                        dependency: 'schema-version-writer',
                        manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
                    })
                )
            }
            const state = yield* repo.readClusterMigrationState()
            const verdict = evaluateSchemaCompatibility({
                localSchemaVersion: row.schemaVersion,
                clusterSchemaVersion: state?.clusterSchemaVersion ?? null,
                appVersion: row.appVersion,
                requiredAppVersion: state?.requiredAppVersion ?? null,
                mode: 'readiness',
                allowNMinusOne: input.allowNMinusOne,
                previousSchemaVersion: input.previousSchemaVersion,
            })
            if (!verdict.compatible) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: verdict.code,
                        reason: verdict.reason,
                        dependency: verdict.dependency,
                        manualPath: verdict.manualPath,
                    })
                )
            }
            return {
                ready: true as const,
                schemaVersion: row.schemaVersion,
                clusterSchemaVersion: state?.clusterSchemaVersion ?? '',
            }
        })
    }

    checkUpgrade(
        input: SchemaCompatibilityUpgradeInput
    ): ReturnType<SchemaCompatibilityServiceShape['checkUpgrade']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const state = yield* repo.readClusterMigrationState()
            if (state === null) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: SCHEMA_STATE_UNKNOWN,
                        reason: 'Cluster migration state is unavailable; upgrade compatibility cannot be verified.',
                        dependency: 'cluster-migration-state',
                        manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
                    })
                )
            }
            const verdict = evaluateSchemaCompatibility({
                localSchemaVersion: input.currentSchemaVersion,
                clusterSchemaVersion: state.clusterSchemaVersion,
                appVersion: input.appVersion ?? input.targetVersion,
                requiredAppVersion:
                    input.requiredAppVersion ?? state.requiredAppVersion,
                targetSchemaVersion: input.targetSchemaVersion,
                mode: 'upgrade',
                currentVersion: input.currentVersion,
                targetVersion: input.targetVersion,
            })
            if (!verdict.compatible) {
                return yield* Effect.fail(
                    new SchemaCompatibilityRefused({
                        code: verdict.code,
                        reason: verdict.reason,
                        dependency: verdict.dependency,
                        manualPath: verdict.manualPath,
                    })
                )
            }
            return verdict
        })
    }

    matrix(
        query: SchemaCompatibilityMatrixQuery = {}
    ): ReturnType<SchemaCompatibilityServiceShape['matrix']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const state = yield* repo.readClusterMigrationState()
            if (state === null) {
                return buildCompatibilityMatrix({
                    clusterState: null,
                    nodes: [],
                    previousSchemaVersion: query.previousSchemaVersion,
                    allowNMinusOne: query.allowNMinusOne,
                })
            }
            const rows = yield* repo.listNodeSchemaVersions()
            return buildCompatibilityMatrix({
                clusterState: {
                    clusterSchemaVersion: state.clusterSchemaVersion,
                    requiredAppVersion: state.requiredAppVersion,
                },
                nodes: rows.map((row) => ({
                    nodeId: row.nodeId,
                    schemaVersion: row.schemaVersion,
                    appVersion: row.appVersion,
                })),
                previousSchemaVersion: query.previousSchemaVersion,
                allowNMinusOne: query.allowNMinusOne,
            })
        })
    }

    status(): ReturnType<SchemaCompatibilityServiceShape['status']> {
        return Effect.gen(function* () {
            const repo = yield* SchemaCompatibilityRepository
            const state = yield* repo.readClusterMigrationState()
            if (state === null) {
                return {
                    available: false as const,
                    reason: 'cluster_migration_state_missing',
                    dependency: 'cluster-migration-state',
                    manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
                }
            }
            const rows = yield* repo.listNodeSchemaVersions()
            const matrix = buildCompatibilityMatrix({
                clusterState: {
                    clusterSchemaVersion: state.clusterSchemaVersion,
                    requiredAppVersion: state.requiredAppVersion,
                },
                nodes: rows.map((row) => ({
                    nodeId: row.nodeId,
                    schemaVersion: row.schemaVersion,
                    appVersion: row.appVersion,
                })),
            })
            if (!matrix.available) return matrix
            return {
                ...matrix,
                consensusNodeIds: [...state.consensusNodeIds],
                recordVersion: state.recordVersion,
                lastConsensusAt: toIso(state.lastConsensusAt),
            }
        })
    }
}

export class SchemaCompatibilityService extends Context.Service<
    SchemaCompatibilityService,
    SchemaCompatibilityServiceShape
>()('fleet/SchemaCompatibilityService') {
    static readonly live = SchemaCompatibilityServiceImpl
}
