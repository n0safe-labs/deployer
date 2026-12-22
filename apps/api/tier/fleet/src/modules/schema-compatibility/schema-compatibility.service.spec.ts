import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { TestClock } from 'effect/testing'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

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
    type SchemaCompatibilityRepositoryShape,
    type UpsertNodeSchemaVersionInput,
    type WriteClusterMigrationStateInput,
} from './schema-compatibility.repository'
import {
    SCHEMA_AHEAD,
    SCHEMA_BEHIND,
    SCHEMA_INCOMPATIBLE,
    SCHEMA_STATE_UNKNOWN,
} from './schema-compatibility.rules'
import { SchemaCompatibilityService } from './schema-compatibility.service'

const MIGRATION_0384 = '20261216022500_0384_audit_org_attribution'
const MIGRATION_0393 = '20261216023400_0393_cluster_setup'
const MIGRATION_0394 = '20261216023500_0394_next'
const FIXED_MS = Date.parse('2026-12-16T10:00:00.000Z')
const FIXED_ISO = new Date(FIXED_MS).toISOString()
const FIXED_DATE = new Date(FIXED_MS)

class InMemorySchemaCompatibilityRepository implements SchemaCompatibilityRepositoryShape {
    rows = new Map<string, NodeSchemaVersionRow>()
    state: ClusterMigrationStateRow | null = null
    forceConflict = false

    upsertNodeSchemaVersion(
        input: UpsertNodeSchemaVersionInput
    ): ReturnType<
        SchemaCompatibilityRepositoryShape['upsertNodeSchemaVersion']
    > {
        const existing = this.rows.get(input.nodeId)
        const row: NodeSchemaVersionRow = {
            nodeId: input.nodeId,
            schemaVersion: input.schemaVersion,
            appliedMigrations: [...input.appliedMigrations],
            appVersion: input.appVersion,
            lastVerification:
                input.verifiedAt === undefined
                    ? FIXED_DATE
                    : new Date(input.verifiedAt),
            createdAt: existing?.createdAt ?? FIXED_DATE,
            updatedAt: FIXED_DATE,
        }
        this.rows.set(row.nodeId, row)
        return Effect.succeed(row)
    }

    findNodeSchemaVersion(
        nodeId: string
    ): ReturnType<SchemaCompatibilityRepositoryShape['findNodeSchemaVersion']> {
        return Effect.succeed(this.rows.get(nodeId) ?? null)
    }

    listNodeSchemaVersions(): ReturnType<
        SchemaCompatibilityRepositoryShape['listNodeSchemaVersions']
    > {
        return Effect.succeed(
            [...this.rows.values()].sort((a, b) =>
                a.nodeId.localeCompare(b.nodeId)
            )
        )
    }

    readClusterMigrationState(): ReturnType<
        SchemaCompatibilityRepositoryShape['readClusterMigrationState']
    > {
        return Effect.succeed(this.state)
    }

    writeClusterMigrationState(
        input: WriteClusterMigrationStateInput
    ): ReturnType<
        SchemaCompatibilityRepositoryShape['writeClusterMigrationState']
    > {
        if (this.forceConflict) return Effect.succeed(null)
        const now = input.now === undefined ? FIXED_DATE : new Date(input.now)
        if (input.expectedRecordVersion === null) {
            if (this.state !== null) return Effect.succeed(null)
            const row: ClusterMigrationStateRow = {
                id: 1,
                clusterSchemaVersion: input.clusterSchemaVersion,
                requiredAppVersion: input.requiredAppVersion,
                consensusNodeIds: [...input.consensusNodeIds],
                recordVersion: 1,
                lastConsensusAt: now,
                createdAt: now,
                updatedAt: now,
            }
            this.state = row
            return Effect.succeed(row)
        }
        if (
            this.state === null ||
            this.state.recordVersion !== input.expectedRecordVersion
        ) {
            return Effect.succeed(null)
        }
        const row: ClusterMigrationStateRow = {
            ...this.state,
            clusterSchemaVersion: input.clusterSchemaVersion,
            requiredAppVersion: input.requiredAppVersion,
            consensusNodeIds: [...input.consensusNodeIds],
            recordVersion: input.expectedRecordVersion + 1,
            lastConsensusAt: now,
            updatedAt: now,
        }
        this.state = row
        return Effect.succeed(row)
    }
}

const service = new SchemaCompatibilityService.live()

type Env = { readonly repo: InMemorySchemaCompatibilityRepository }

function makeEnv(
    repo: InMemorySchemaCompatibilityRepository = new InMemorySchemaCompatibilityRepository()
): Env {
    return { repo }
}

function run<A, E, R>(effect: Effect.Effect<A, E, R>, env: Env): Promise<A> {
    const wrapped = Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_MS)
        return yield* effect
    }).pipe(
        Effect.provideService(SchemaCompatibilityRepository, env.repo as never),
        Effect.provideService(FleetDb, {} as never),
        Effect.provideService(DatabasePort, {} as never),
        Effect.provide(TestClock.layer())
    )
    return Effect.runPromise(wrapped as never)
}

function seedNode(
    repo: InMemorySchemaCompatibilityRepository,
    over: Partial<NodeSchemaVersionRow> & { readonly nodeId: string }
): void {
    repo.rows.set(over.nodeId, {
        nodeId: over.nodeId,
        schemaVersion: over.schemaVersion ?? MIGRATION_0393,
        appliedMigrations: over.appliedMigrations ?? [MIGRATION_0393],
        appVersion: over.appVersion ?? '1.2.0',
        lastVerification: over.lastVerification ?? FIXED_DATE,
        createdAt: over.createdAt ?? FIXED_DATE,
        updatedAt: over.updatedAt ?? FIXED_DATE,
    })
}

function seedState(
    repo: InMemorySchemaCompatibilityRepository,
    over: Partial<ClusterMigrationStateRow> = {}
): void {
    repo.state = {
        id: 1,
        clusterSchemaVersion: over.clusterSchemaVersion ?? MIGRATION_0393,
        requiredAppVersion: over.requiredAppVersion ?? '1.0.0',
        consensusNodeIds: over.consensusNodeIds ?? [],
        recordVersion: over.recordVersion ?? 1,
        lastConsensusAt: over.lastConsensusAt ?? FIXED_DATE,
        createdAt: over.createdAt ?? FIXED_DATE,
        updatedAt: over.updatedAt ?? FIXED_DATE,
    }
}

async function captureFailure(
    effect: Effect.Effect<unknown, unknown, never>,
    env: Env
): Promise<unknown> {
    try {
        await run(effect as never, env)
        return null
    } catch (error) {
        return error
    }
}

describe('schema version writer', () => {
    it('validates non-empty fields and upserts the node row with lastVerification', async () => {
        const env = makeEnv()
        const invalid = await captureFailure(
            service.reportNodeSchemaVersion({
                nodeId: ' ',
                schemaVersion: MIGRATION_0393,
                appliedMigrations: [MIGRATION_0393],
                appVersion: '1.2.0',
            }),
            env
        )
        expect(invalid).toBeInstanceOf(SchemaCompatibilityValidation)
        expect(env.repo.rows.size).toBe(0)

        const first = await run(
            service.reportNodeSchemaVersion({
                nodeId: 'node-a',
                schemaVersion: MIGRATION_0393,
                appliedMigrations: [MIGRATION_0384, MIGRATION_0393],
                appVersion: '1.2.0',
            }),
            env
        )
        expect(first).toMatchObject({
            nodeId: 'node-a',
            schemaVersion: MIGRATION_0393,
            appliedMigrations: [MIGRATION_0384, MIGRATION_0393],
            appVersion: '1.2.0',
            lastVerification: FIXED_ISO,
        })
        expect(env.repo.rows.get('node-a')?.lastVerification).toEqual(
            new Date(FIXED_MS)
        )

        const second = await run(
            service.reportNodeSchemaVersion({
                nodeId: 'node-a',
                schemaVersion: MIGRATION_0394,
                appliedMigrations: [
                    MIGRATION_0384,
                    MIGRATION_0393,
                    MIGRATION_0394,
                ],
                appVersion: '1.3.0',
            }),
            env
        )
        expect(second).toMatchObject({
            nodeId: 'node-a',
            schemaVersion: MIGRATION_0394,
            appVersion: '1.3.0',
        })
        expect(env.repo.rows.size).toBe(1)
    })
})

describe('consensus recompute', () => {
    it('uses a shared schemaVersion and increments recordVersion from existing state', async () => {
        const env = makeEnv()
        seedNode(env.repo, { nodeId: 'n1', appVersion: '1.2.0' })
        seedNode(env.repo, { nodeId: 'n2', appVersion: '1.3.0' })
        seedState(env.repo, { recordVersion: 4, requiredAppVersion: '1.1.0' })
        const state = await run(
            service.recomputeConsensus({ activeNodeIds: ['n1', 'n2'] }),
            env
        )
        expect(state).toMatchObject({
            clusterSchemaVersion: MIGRATION_0393,
            requiredAppVersion: '1.1.0',
            consensusNodeIds: ['n1', 'n2'],
            recordVersion: 5,
            lastConsensusAt: FIXED_ISO,
        })
    })

    it('derives the latest common applied migration when rows diverge', async () => {
        const env = makeEnv()
        seedNode(env.repo, {
            nodeId: 'n1',
            schemaVersion: MIGRATION_0394,
            appliedMigrations: [MIGRATION_0384, MIGRATION_0393, MIGRATION_0394],
            appVersion: '1.4.0',
        })
        seedNode(env.repo, {
            nodeId: 'n2',
            schemaVersion: MIGRATION_0393,
            appliedMigrations: [MIGRATION_0384, MIGRATION_0393],
            appVersion: '1.2.0',
        })
        const state = await run(
            service.recomputeConsensus({
                activeNodeIds: ['n1', 'n2'],
                requiredAppVersion: '1.5.0',
            }),
            env
        )
        expect(state.clusterSchemaVersion).toBe(MIGRATION_0393)
        expect(state.requiredAppVersion).toBe('1.5.0')
    })

    it('falls back to the max active node appVersion when no required version exists', async () => {
        const env = makeEnv()
        seedNode(env.repo, { nodeId: 'n1', appVersion: '1.2.0' })
        seedNode(env.repo, { nodeId: 'n2', appVersion: '1.10.0' })
        seedNode(env.repo, { nodeId: 'n3', appVersion: '1.3.0' })
        const state = await run(
            service.recomputeConsensus({ activeNodeIds: ['n1', 'n2'] }),
            env
        )
        expect(state.requiredAppVersion).toBe('1.10.0')
        expect(state.consensusNodeIds).toEqual(['n1', 'n2'])
    })

    it('refuses missing active node rows, empty active sets and no common migration without fabricating state', async () => {
        const env = makeEnv()
        seedNode(env.repo, { nodeId: 'n1' })
        const missing = await captureFailure(
            service.recomputeConsensus({ activeNodeIds: ['n1', 'ghost'] }),
            env
        )
        expect(missing).toBeInstanceOf(SchemaCompatibilityRefused)
        expect(missing).toMatchObject({
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'schema-version-writer',
            reason: expect.stringContaining('ghost') as string,
        })
        expect(env.repo.state).toBeNull()

        const empty = await captureFailure(
            service.recomputeConsensus({ activeNodeIds: [] }),
            env
        )
        expect(empty).toBeInstanceOf(SchemaCompatibilityRefused)
        expect(empty).toMatchObject({ code: SCHEMA_STATE_UNKNOWN })

        seedNode(env.repo, {
            nodeId: 'n2',
            schemaVersion: MIGRATION_0394,
            appliedMigrations: [MIGRATION_0394],
        })
        const noCommon = await captureFailure(
            service.recomputeConsensus({ activeNodeIds: ['n1', 'n2'] }),
            env
        )
        expect(noCommon).toBeInstanceOf(SchemaCompatibilityRefused)
        expect(noCommon).toMatchObject({ code: SCHEMA_INCOMPATIBLE })
        expect(env.repo.state).toBeNull()
    })

    it('turns a lost CAS write into SchemaCompatibilityConflict', async () => {
        const env = makeEnv()
        seedNode(env.repo, { nodeId: 'n1' })
        env.repo.forceConflict = true
        const conflict = await captureFailure(
            service.recomputeConsensus({ activeNodeIds: ['n1'] }),
            env
        )
        expect(conflict).toBeInstanceOf(SchemaCompatibilityConflict)
        expect(conflict).toMatchObject({ code: 'SchemaConsensusConflict' })
    })
})

describe('join and readiness checks', () => {
    it('checks join against persisted cluster state and refuses skew', async () => {
        const env = makeEnv()
        seedState(env.repo)
        expect(
            await run(
                service.checkJoin({
                    nodeId: 'n1',
                    localSchemaVersion: MIGRATION_0393,
                    appVersion: '1.2.0',
                }),
                env
            )
        ).toEqual({ compatible: true })

        const behind = await captureFailure(
            service.checkJoin({
                nodeId: 'n1',
                localSchemaVersion: MIGRATION_0384,
                appVersion: '1.2.0',
            }),
            env
        )
        expect(behind).toMatchObject({ code: SCHEMA_BEHIND })

        const ahead = await captureFailure(
            service.checkJoin({
                nodeId: 'n1',
                localSchemaVersion: MIGRATION_0394,
                appVersion: '1.2.0',
            }),
            env
        )
        expect(ahead).toMatchObject({ code: SCHEMA_AHEAD })
    })

    it('accepts N-1 join only when allowed and otherwise refuses SCHEMA_BEHIND', async () => {
        const env = makeEnv()
        seedState(env.repo)
        expect(
            await run(
                service.checkJoin({
                    nodeId: 'n1',
                    localSchemaVersion: MIGRATION_0384,
                    appVersion: '1.2.0',
                    allowNMinusOne: true,
                    previousSchemaVersion: MIGRATION_0384,
                }),
                env
            )
        ).toEqual({ compatible: true })

        const denied = await captureFailure(
            service.checkJoin({
                nodeId: 'n1',
                localSchemaVersion: MIGRATION_0384,
                appVersion: '1.2.0',
                previousSchemaVersion: MIGRATION_0384,
            }),
            env
        )
        expect(denied).toMatchObject({ code: SCHEMA_BEHIND })
    })

    it('refuses missing cluster state instead of trusting an override', async () => {
        const env = makeEnv()
        const refused = await captureFailure(
            service.checkJoin({
                nodeId: 'n1',
                localSchemaVersion: MIGRATION_0393,
                appVersion: '1.2.0',
            }),
            env
        )
        expect(refused).toBeInstanceOf(SchemaCompatibilityRefused)
        expect(refused).toMatchObject({
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'cluster-migration-state',
        })
    })

    it('requires a persisted schema row for readiness and refuses missing state by name', async () => {
        const env = makeEnv()
        seedState(env.repo)
        const missing = await captureFailure(
            service.checkReadiness({ nodeId: 'ghost' }),
            env
        )
        expect(missing).toBeInstanceOf(SchemaCompatibilityRefused)
        expect(missing).toMatchObject({
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'schema-version-writer',
            reason: expect.stringContaining('ghost') as string,
        })

        seedNode(env.repo, {
            nodeId: 'n1',
            schemaVersion: MIGRATION_0393,
            appVersion: '1.2.0',
        })
        expect(
            await run(service.checkReadiness({ nodeId: 'n1' }), env)
        ).toEqual({
            ready: true,
            schemaVersion: MIGRATION_0393,
            clusterSchemaVersion: MIGRATION_0393,
        })

        seedNode(env.repo, {
            nodeId: 'n2',
            schemaVersion: MIGRATION_0384,
            appVersion: '1.2.0',
        })
        const behind = await captureFailure(
            service.checkReadiness({ nodeId: 'n2' }),
            env
        )
        expect(behind).toMatchObject({ code: SCHEMA_BEHIND })
    })
})

describe('upgrade checks', () => {
    const input = {
        currentVersion: '1.0.0',
        targetVersion: '1.1.0',
        currentSchemaVersion: MIGRATION_0393,
        targetSchemaVersion: MIGRATION_0394,
    }

    it('accepts N -> N+1, refuses N -> N+2, downgrade, schema regression and major mismatch', async () => {
        const env = makeEnv()
        seedState(env.repo, { requiredAppVersion: '1.0.0' })
        expect(await run(service.checkUpgrade(input), env)).toEqual({
            compatible: true,
        })

        const jump = await captureFailure(
            service.checkUpgrade({ ...input, targetVersion: '1.2.0' }),
            env
        )
        expect(jump).toMatchObject({ code: SCHEMA_INCOMPATIBLE })

        const downgrade = await captureFailure(
            service.checkUpgrade({
                ...input,
                currentVersion: '1.1.0',
                targetVersion: '1.0.0',
            }),
            env
        )
        expect(downgrade).toMatchObject({ code: SCHEMA_INCOMPATIBLE })

        const schemaRegression = await captureFailure(
            service.checkUpgrade({
                ...input,
                targetSchemaVersion: MIGRATION_0384,
            }),
            env
        )
        expect(schemaRegression).toMatchObject({ code: SCHEMA_AHEAD })

        const major = await captureFailure(
            service.checkUpgrade({ ...input, targetVersion: '2.0.0' }),
            env
        )
        expect(major).toMatchObject({ code: SCHEMA_INCOMPATIBLE })
    })

    it('refuses when cluster migration state is missing', async () => {
        const env = makeEnv()
        const refused = await captureFailure(service.checkUpgrade(input), env)
        expect(refused).toMatchObject({
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'cluster-migration-state',
        })
    })
})

describe('matrix and status', () => {
    it('returns an explicit unavailable result when cluster state is missing', async () => {
        const env = makeEnv()
        seedNode(env.repo, { nodeId: 'n1' })
        const matrix = await run(service.matrix(), env)
        expect(matrix).toEqual({
            available: false,
            reason: 'cluster_migration_state_missing',
            dependency: 'cluster-migration-state',
            manualPath:
                'docs/feature-wave/I06-integration.md#migration-compatibility',
        })
        const status = await run(service.status(), env)
        expect(status).toMatchObject({ available: false })
    })

    it('builds matrix rows from persisted node rows and reports state metadata in status', async () => {
        const env = makeEnv()
        seedState(env.repo, {
            consensusNodeIds: ['n1'],
            recordVersion: 3,
        })
        seedNode(env.repo, {
            nodeId: 'n1',
            schemaVersion: MIGRATION_0393,
            appVersion: '1.2.0',
        })
        seedNode(env.repo, {
            nodeId: 'n2',
            schemaVersion: MIGRATION_0384,
            appVersion: '1.2.0',
        })
        const matrix = await run(
            service.matrix({
                previousSchemaVersion: MIGRATION_0384,
                allowNMinusOne: true,
            }),
            env
        )
        expect(matrix).toMatchObject({
            available: true,
            clusterSchemaVersion: MIGRATION_0393,
            requiredAppVersion: '1.0.0',
            nMinusOne: {
                allowed: true,
                previousSchemaVersion: MIGRATION_0384,
            },
            rows: [
                { nodeId: 'n1', status: 'compatible' },
                { nodeId: 'n2', status: 'compatible' },
            ],
        })

        const denied = await run(service.matrix({}), env)
        expect(denied.available).toBe(true)
        if (denied.available) {
            expect(denied.rows[1]).toMatchObject({
                nodeId: 'n2',
                status: 'SCHEMA_BEHIND',
            })
        }

        const status = await run(service.status(), env)
        expect(status).toMatchObject({
            available: true,
            consensusNodeIds: ['n1'],
            recordVersion: 3,
            lastConsensusAt: FIXED_ISO,
        })
    })
})
