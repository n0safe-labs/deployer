/* eslint-disable turbo/no-undeclared-env-vars -- the spec selects the projection app role before module boot; a runtime input, not a build input */
import {
    chmodSync,
    existsSync,
    mkdtempSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { Effect, Exit, Logger, Scope } from 'effect'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'

import type { ClusterSnapshot } from '@deployer/contracts-entities'
import { EffectRuntimeModule } from '@deployer/nest-effect'
import {
    ClusterNodeInventoryRepository,
    ClusterNodeRepository,
    LocalDatabase,
    migrateLocalDatabase,
    NodeConfigRepository,
    openLocalDatabase,
    type ClusterNodeInventoryRepositoryShape,
    type ClusterNodeRepositoryShape,
    type LocalDatabaseShape,
} from '@deployer/node-state'
import { encryptSecret } from '@deployer/schema/codecs/codec-registry'
import { LOCAL_MIGRATIONS_DIR } from '@deployer/schema/migrations'

import {
    bindEncryptionRoot,
    deriveColumnKeyRing,
    registerSchemaCodecs,
} from '../../../config/drizzle/schema-codecs'
import { EnvService } from '../../../config/env/env.module'
import { PlatformSecret, type PlatformSecretShape } from '../auth/orpc/secrets'

import { agentNodeRecords } from './agent-node-records'
import {
    LegacyBackupRoot,
    legacyBackupRootAccepted,
    type LegacyBackupRootShape,
} from './legacy-backup-root'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from './node-config.snapshot'
import { NodeSecretsProjectionReader } from './node-secrets-projection'
import { NodeStateModule } from './node-state.module'
import {
    PROJECTION_APP_PURPOSES,
    type ProjectionAppRole,
} from './projection-app-roles'
import { PurposeSecrets, type PurposeSecretsShape } from './purpose-secrets'

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'
const SECRET_ONE = '0123456789abcdef'.repeat(4)
const SECRET_TWO = 'fedcba9876543210'.repeat(4)
const SECRET_LOCAL = '9f3c2a1b7d4e5f60a1b2c3d4e5f60718'
const PURPOSE_KEYS = {
    session: '1'.repeat(64),
    column: '2'.repeat(64),
    claim: SECRET_ONE,
    ingress: '3'.repeat(64),
    workload: '4'.repeat(64),
    backup: '5'.repeat(64),
    sso: '6'.repeat(64),
    'sso-legacy': '7'.repeat(64),
} as const
const DATABASE_URL = 'postgresql://deployer:db-pass@db:5432/deployer'
const PROJECTION_ENV_KEYS = [
    'NODE_CONFIG_PROJECTION_APP',
    'SERVICE_NAME',
    'OTEL_SERVICE_NAME',
    'NODE_AGENT_ADMIN_SOCKET',
] as const
let savedProjectionEnv: Record<string, string | undefined> = {}

const dirs: string[] = []
const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'node-state-boot-'))
    dirs.push(dir)
    return dir
}

let previousAgentSocket: string | undefined

beforeAll(() => {
    previousAgentSocket = process.env.NODE_AGENT_SOCKET
    process.env.NODE_AGENT_SOCKET = join(tmpdir(), 'no-such-node-agent.sock')
})

afterAll(() => {
    if (previousAgentSocket === undefined) {
        delete process.env.NODE_AGENT_SOCKET
    } else {
        process.env.NODE_AGENT_SOCKET = previousAgentSocket
    }
})

beforeEach(() => {
    savedProjectionEnv = {}
    for (const key of PROJECTION_ENV_KEYS) {
        savedProjectionEnv[key] = process.env[key]
        Reflect.deleteProperty(process.env, key)
    }
})

afterEach(() => {
    for (const key of PROJECTION_ENV_KEYS) {
        const value = savedProjectionEnv[key]
        if (value === undefined) {
            Reflect.deleteProperty(process.env, key)
        } else {
            process.env[key] = value
        }
    }
    savedProjectionEnv = {}
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const envFor = (
    dir: string,
    overrides: Record<string, unknown> = {}
): EnvService =>
    ({
        get: (key: string) =>
            (
                ({
                    NODE_CONFIG_SOURCE: 'prefer',
                    NODE_LOCAL_DB_ENABLED: true,
                    NODE_LOCAL_DB_PATH: join(dir, 'data', 'local.db'),
                    NODE_CONFIG_PROJECTION_PATH: join(dir, 'node-secrets.json'),
                    ...overrides,
                }) as Record<string, unknown>
            )[key],
    }) as unknown as EnvService

const purposeRings = (
    overrides: Partial<
        Record<
            keyof typeof PURPOSE_KEYS,
            { current: string; previous: { generation: number; key: string }[] }
        >
    > = {}
) => ({
    session: { current: PURPOSE_KEYS.session, previous: [] },
    column: { current: PURPOSE_KEYS.column, previous: [] },
    claim: { current: PURPOSE_KEYS.claim, previous: [] },
    ingress: { current: PURPOSE_KEYS.ingress, previous: [] },
    workload: { current: PURPOSE_KEYS.workload, previous: [] },
    ...overrides,
})

const appPurposeRings = (
    app: ProjectionAppRole,
    overrides: Partial<
        Record<
            keyof typeof PURPOSE_KEYS,
            { current: string; previous: { generation: number; key: string }[] }
        >
    > = {}
) => {
    const all = {
        session: { current: PURPOSE_KEYS.session, previous: [] },
        column: { current: PURPOSE_KEYS.column, previous: [] },
        claim: { current: PURPOSE_KEYS.claim, previous: [] },
        ingress: { current: PURPOSE_KEYS.ingress, previous: [] },
        workload: { current: PURPOSE_KEYS.workload, previous: [] },
        backup: { current: PURPOSE_KEYS.backup, previous: [] },
        sso: { current: PURPOSE_KEYS.sso, previous: [] },
        'sso-legacy': { current: PURPOSE_KEYS['sso-legacy'], previous: [] },
        ...overrides,
    }
    const purposes: Partial<Record<keyof typeof PURPOSE_KEYS, unknown>> = {}
    for (const purpose of PROJECTION_APP_PURPOSES[app]) {
        purposes[purpose] = all[purpose]
    }
    return purposes
}

const publicNode = () => ({
    nodeId: NODE_ID,
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: '1.2.3',
    upgradedAtVersion: null,
    meshUrlsSnapshot: [],
    databaseProvisioning: 'local',
    configuredAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:01:00.000Z',
    scanConfig: null,
    postSetupFlags: null,
    swarmConfig: null,
})

const projection = (overrides: Record<string, unknown> = {}) => ({
    v: 2,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    purposes: purposeRings(),
    databaseUrl: DATABASE_URL,
    node: publicNode(),
    ...overrides,
})

const legacyProjection = (overrides: Record<string, unknown> = {}) => ({
    v: 1,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    platformSecret: SECRET_ONE,
    platformSecretPrevious: [],
    databaseUrl: DATABASE_URL,
    node: publicNode(),
    ...overrides,
})

const appProjection = (
    app: ProjectionAppRole,
    overrides: Record<string, unknown> = {}
) => ({
    v: 3,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    app,
    purposes: appPurposeRings(app),
    databaseUrl: DATABASE_URL,
    node: publicNode(),
    ...overrides,
})

const writeProjection = (path: string, value: unknown): void => {
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 })
    chmodSync(path, 0o600)
}

const identityReader = (
    path: string,
    identity: () => { nodeId: string } = () => ({ nodeId: NODE_ID })
): NodeSecretsProjectionReader =>
    new NodeSecretsProjectionReader({
        path,
        identity,
        allowLegacyV2: true,
        warn: () => Effect.void,
    })

const appIdentityReader = (
    path: string,
    app: ProjectionAppRole,
    identity: () => { nodeId: string } = () => ({ nodeId: NODE_ID })
): NodeSecretsProjectionReader =>
    new NodeSecretsProjectionReader({
        path,
        identity,
        app,
        warn: () => Effect.void,
    })

const boot = async (
    env: EnvService,
    projectionReader?: NodeSecretsProjectionReader
) => {
    const builder = Test.createTestingModule({
        imports: [EffectRuntimeModule, NodeStateModule],
    })
        .overrideProvider(EnvService)
        .useValue(env)
    if (projectionReader !== undefined) {
        builder
            .overrideProvider(NodeSecretsProjectionReader)
            .useValue(projectionReader)
    }
    const module = await builder.compile()
    try {
        await module.init()
        return module
    } catch (error) {
        await module.close().catch(() => undefined)
        throw error
    }
}

const seedLocal = async (
    databasePath: string,
    localSecret: string
): Promise<void> => {
    await Effect.runPromise(
        Effect.gen(function* () {
            const scope = yield* Scope.make()
            try {
                const database = yield* openLocalDatabase({
                    databasePath,
                }).pipe(Scope.provide(scope))
                yield* migrateLocalDatabase(database, LOCAL_MIGRATIONS_DIR)
                yield* new NodeConfigRepository.live(database).upsert({
                    nodeId: 'local-node',
                    strategy: 'local',
                    setupState: 'setup_done',
                    databaseUrl: 'postgresql://local:pass@localhost:5432/local',
                    databaseProvisioning: 'local',
                    platformSecret: localSecret,
                    platformSecretUpdatedAt: '2026-12-14T00:00:00.000Z',
                    platformSecretGeneration: 1,
                    platformSecretPrevious: [],
                    updatedAt: '2026-12-14T00:00:00.000Z',
                })
            } finally {
                yield* Scope.close(scope, Exit.void)
            }
        })
    )
}

describe('NodeStateModule projection boot', () => {
    it('reads secrets and the databaseUrl from a valid projection without opening SQLite', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'projection',
                NODE_LOCAL_DB_ENABLED: true,
                NODE_LOCAL_DB_PATH: localPath,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            }),
            identityReader(projectionPath)
        )
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            expect(await Effect.runPromise(secret.accepted())).toEqual([
                SECRET_ONE,
            ])

            const snapshot =
                module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
            await Effect.runPromise(snapshot.refresh())
            expect(snapshot.current()).toMatchObject({
                databaseUrl: DATABASE_URL,
                platformSecretGeneration: 1,
                platformSecret: SECRET_ONE,
            })
            expect(existsSync(join(dir, 'data'))).toBe(false)
            expect(existsSync(localPath)).toBe(false)

            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_ONE
            )
            expect(await Effect.runPromise(purposes.get('column'))).toBe(
                PURPOSE_KEYS.column
            )
            expect(await Effect.runPromise(purposes.accepted('claim'))).toEqual(
                [SECRET_ONE]
            )
            expect(await Effect.runPromise(purposes.ring('column'))).toEqual({
                generation: 1,
                current: PURPOSE_KEYS.column,
                previous: [],
            })
        } finally {
            await module.close()
        }
    })

    it('observes a projection rotation without restarting', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'projection',
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            }),
            identityReader(projectionPath)
        )
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            const snapshot =
                module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            expect(
                await Effect.runPromise(purposes.ring('claim'))
            ).toMatchObject({ generation: 1, current: SECRET_ONE })

            writeProjection(
                projectionPath,
                projection({
                    generation: 2,
                    purposes: purposeRings({
                        claim: {
                            current: SECRET_TWO,
                            previous: [{ generation: 1, key: SECRET_ONE }],
                        },
                    }),
                    databaseUrl: 'postgresql://deployer:next@db:5432/deployer',
                })
            )
            utimesSync(projectionPath, new Date(), new Date(Date.now() + 1000))

            expect(await Effect.runPromise(secret.get())).toBe(SECRET_TWO)
            expect(await Effect.runPromise(secret.accepted())).toEqual([
                SECRET_TWO,
                SECRET_ONE,
            ])
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_TWO
            )
            expect(await Effect.runPromise(purposes.accepted('claim'))).toEqual(
                [SECRET_TWO, SECRET_ONE]
            )
            expect(
                await Effect.runPromise(purposes.ring('claim'))
            ).toMatchObject({
                generation: 2,
                previous: [{ generation: 1, key: SECRET_ONE }],
            })
            await Effect.runPromise(snapshot.refresh())
            expect(snapshot.current()).toMatchObject({
                databaseUrl: 'postgresql://deployer:next@db:5432/deployer',
                platformSecretGeneration: 2,
                platformSecret: SECRET_TWO,
            })
        } finally {
            await module.close()
        }
    })

    it('fails boot on a missing projection in projection mode and creates no local DB or secret', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'projection',
            NODE_LOCAL_DB_PATH: localPath,
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
        })

        await expect(boot(env)).rejects.toThrow(/projection/i)
        expect(existsSync(localPath)).toBe(false)
        expect(existsSync(join(dir, 'data'))).toBe(false)
        expect(existsSync(projectionPath)).toBe(false)
    })

    it('fails boot when projection mode cannot validate the node identity', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'projection',
            NODE_LOCAL_DB_PATH: localPath,
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
        })

        await expect(boot(env)).rejects.toThrow(/identity unavailable/i)
        expect(existsSync(localPath)).toBe(false)
        expect(existsSync(join(dir, 'data'))).toBe(false)
    })

    it('boots a valid projection when the environment lacks NODE_LOCAL_DB_PATH', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'projection',
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
            NODE_LOCAL_DB_PATH: undefined,
        })
        const module = await boot(env, identityReader(projectionPath))
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            expect(await Effect.runPromise(secret.accepted())).toEqual([
                SECRET_ONE,
            ])
            const snapshot =
                module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
            await Effect.runPromise(snapshot.refresh())
            expect(snapshot.current()?.databaseUrl).toBe(DATABASE_URL)
        } finally {
            await module.close()
        }
    })

    it('does not create local.db when NODE_LOCAL_DB_ENABLED=false', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'off',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: localPath,
            })
        )
        try {
            expect(existsSync(localPath)).toBe(false)
            const local = module.get<LocalDatabaseShape>(LocalDatabase)
            const exit = await Effect.runPromiseExit(
                local.use('read node_config', () => null)
            )
            expect(Exit.isFailure(exit)).toBe(true)
        } finally {
            await module.close()
        }
    })

    it('keeps cluster state in memory when projection mode disables the local database', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'projection',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: localPath,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            }),
            identityReader(projectionPath)
        )
        try {
            const cluster = module.get<ClusterNodeRepositoryShape>(
                ClusterNodeRepository
            )
            const snapshot: ClusterSnapshot = {
                clusterId: 'cluster-abc',
                clusterName: null,
                localNodeState: 'active',
                controlAvailable: true,
                nodeCount: 1,
                managerCount: 1,
                localNode: {
                    nodeId: NODE_ID,
                    hostname: 'node-1',
                    swarmRole: 'manager',
                    platformRole: 'both',
                    isMaster: true,
                    isIngress: false,
                    availability: 'active',
                    capacity: { nanoCpus: null, memoryBytes: null },
                    labels: {},
                    lastHeartbeatAt: '2026-12-14T00:00:00.000Z',
                },
                master: {
                    nodeId: NODE_ID,
                    term: 1,
                    electedAt: '2026-12-14T00:00:00.000Z',
                    heartbeatAt: '2026-12-14T00:00:00.000Z',
                    reason: 'raft_leader',
                },
                membership: {
                    nodeId: NODE_ID,
                    state: 'active',
                    joinedAt: '2026-12-14T00:00:00.000Z',
                },
            }
            const row = await Effect.runPromise(
                cluster.upsertFromSnapshot(snapshot, {
                    worker: 'worker-token',
                    manager: 'manager-token',
                })
            )
            expect(row).toMatchObject({
                clusterId: 'cluster-abc',
                masterTerm: 1,
                joinTokenWorker: 'worker-token',
                joinTokenManager: 'manager-token',
            })
            expect(await Effect.runPromise(cluster.find())).toEqual(row)

            const inventory = module.get<ClusterNodeInventoryRepositoryShape>(
                ClusterNodeInventoryRepository
            )
            const stored = await Effect.runPromise(
                inventory.upsertFromEngine({
                    nodeId: 'node-1',
                    hostname: 'node-1',
                    swarmRole: 'manager',
                    platformRole: 'both',
                    isLeader: true,
                    isIngress: false,
                    availability: 'active',
                    state: 'ready',
                    nanoCpus: null,
                    memoryBytes: null,
                    labels: {},
                })
            )
            expect(stored).toMatchObject({
                nodeId: 'node-1',
                state: 'active',
            })
            expect(await Effect.runPromise(inventory.list())).toEqual([stored])

            const local = module.get<LocalDatabaseShape>(LocalDatabase)
            const exit = await Effect.runPromiseExit(
                local.use('read node_config', () => null)
            )
            expect(Exit.isFailure(exit)).toBe(true)
            expect(existsSync(localPath)).toBe(false)
            expect(existsSync(join(dir, 'data'))).toBe(false)
        } finally {
            await module.close()
        }
    })

    it.each(['off', 'prefer'] as const)(
        'keeps the SQLite fallback when the projection file is ENOENT (source=%s)',
        async (source) => {
            const dir = tempDir()
            const localPath = join(dir, 'data', 'local.db')
            await seedLocal(localPath, SECRET_LOCAL)
            const module = await boot(
                envFor(dir, {
                    NODE_CONFIG_SOURCE: source,
                    NODE_LOCAL_DB_ENABLED: true,
                    NODE_LOCAL_DB_PATH: localPath,
                    NODE_CONFIG_PROJECTION_PATH: join(
                        dir,
                        'no-projection.json'
                    ),
                })
            )
            try {
                const secret = module.get<PlatformSecretShape>(PlatformSecret)
                expect(await Effect.runPromise(secret.get())).toBe(SECRET_LOCAL)
                expect(await Effect.runPromise(secret.accepted())).toEqual([
                    SECRET_LOCAL,
                ])
                const snapshot =
                    module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
                await Effect.runPromise(snapshot.refresh())
                expect(snapshot.current()?.databaseUrl).toBe(
                    'postgresql://local:pass@localhost:5432/local'
                )
                const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
                expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                    SECRET_LOCAL
                )
                expect(await Effect.runPromise(purposes.get('column'))).toBe(
                    deriveColumnKeyRing({
                        generation: 1,
                        value: SECRET_LOCAL,
                        previous: [],
                    }).current
                )
                expect(
                    await Effect.runPromise(purposes.accepted('claim'))
                ).toEqual([SECRET_LOCAL])
                expect(existsSync(localPath)).toBe(true)
            } finally {
                await module.close()
            }
        }
    )

    it('rejects a v1 projection in projection source without creating local.db', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, legacyProjection())
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'projection',
            NODE_LOCAL_DB_ENABLED: true,
            NODE_LOCAL_DB_PATH: localPath,
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
        })

        await expect(boot(env, identityReader(projectionPath))).rejects.toThrow(
            /legacy projection v1 is not accepted/i
        )
        expect(existsSync(localPath)).toBe(false)
        expect(existsSync(join(dir, 'data'))).toBe(false)
    })

    it('accepts a legacy v1 projection in prefer with raw-root compatibility keys and derived column keys', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(
            projectionPath,
            legacyProjection({
                generation: 2,
                platformSecret: SECRET_TWO,
                platformSecretPrevious: [{ generation: 1, value: SECRET_ONE }],
            })
        )
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'prefer',
            NODE_LOCAL_DB_ENABLED: false,
            NODE_LOCAL_DB_PATH: localPath,
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
        })
        const legacyReader = new NodeSecretsProjectionReader({
            path: projectionPath,
            identity: () => ({ nodeId: NODE_ID }),
            allowLegacyV1: true,
            warn: () => Effect.void,
        })
        const module = await boot(env, legacyReader)
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_TWO)
            expect(await Effect.runPromise(secret.accepted())).toEqual([
                SECRET_TWO,
                SECRET_ONE,
            ])

            const legacyColumnRing = deriveColumnKeyRing({
                generation: 2,
                value: SECRET_TWO,
                previous: [{ generation: 1, value: SECRET_ONE }],
            })
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_TWO
            )
            expect(await Effect.runPromise(purposes.get('column'))).toBe(
                legacyColumnRing.current
            )
            expect(await Effect.runPromise(purposes.ring('column'))).toEqual(
                legacyColumnRing
            )
            expect(
                await Effect.runPromise(purposes.accepted('column'))
            ).toEqual([
                legacyColumnRing.current,
                ...legacyColumnRing.previous.map((entry) => entry.key),
            ])

            const snapshot =
                module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
            await Effect.runPromise(snapshot.refresh())
            expect(snapshot.current()).toMatchObject({
                databaseUrl: DATABASE_URL,
                platformSecretGeneration: 2,
                platformSecret: SECRET_TWO,
            })
            expect(existsSync(localPath)).toBe(false)
        } finally {
            await module.close()
        }
    })

    it('uses a v2 projection in prefer with distinct claim and column rings', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'prefer',
            NODE_LOCAL_DB_ENABLED: false,
            NODE_LOCAL_DB_PATH: localPath,
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
        })
        const module = await boot(env, identityReader(projectionPath))
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            expect(await Effect.runPromise(secret.accepted())).toEqual([
                SECRET_ONE,
            ])
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_ONE
            )
            expect(await Effect.runPromise(purposes.get('column'))).toBe(
                PURPOSE_KEYS.column
            )
            expect(await Effect.runPromise(purposes.get('column'))).not.toBe(
                PURPOSE_KEYS.claim
            )
            expect(await Effect.runPromise(purposes.ring('column'))).toEqual({
                generation: 1,
                current: PURPOSE_KEYS.column,
                previous: [],
            })
            expect(existsSync(localPath)).toBe(false)
        } finally {
            await module.close()
        }
    })

    it('ignores the projection when source is off and uses the local legacy root', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        await seedLocal(localPath, SECRET_LOCAL)
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'off',
                NODE_LOCAL_DB_ENABLED: true,
                NODE_LOCAL_DB_PATH: localPath,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_LOCAL)
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_LOCAL
            )
            expect(await Effect.runPromise(purposes.get('column'))).toBe(
                deriveColumnKeyRing({
                    generation: 1,
                    value: SECRET_LOCAL,
                    previous: [],
                }).current
            )
            const snapshot =
                module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
            await Effect.runPromise(snapshot.refresh())
            expect(snapshot.current()?.databaseUrl).toBe(
                'postgresql://local:pass@localhost:5432/local'
            )
        } finally {
            await module.close()
        }
    })

    it('fails projection boot when purposes is null (no secret yet)', async () => {
        const dir = tempDir()
        const localPath = join(dir, 'data', 'local.db')
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection({ purposes: null }))
        const env = envFor(dir, {
            NODE_CONFIG_SOURCE: 'projection',
            NODE_LOCAL_DB_ENABLED: true,
            NODE_LOCAL_DB_PATH: localPath,
            NODE_CONFIG_PROJECTION_PATH: projectionPath,
        })

        await expect(boot(env, identityReader(projectionPath))).rejects.toThrow(
            /has no platform secret/i
        )
        expect(existsSync(localPath)).toBe(false)
        expect(existsSync(join(dir, 'data'))).toBe(false)
    })

    it('fails projection column sealing closed when the projection becomes invalid or loses purposes', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const reader = identityReader(projectionPath)
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'projection',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            }),
            reader
        )
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            registerSchemaCodecs()
            const sealed = encryptSecret('before')
            expect(sealed.startsWith('enc:v1:')).toBe(true)

            writeProjection(projectionPath, { ...projection(), v: 3 })
            utimesSync(projectionPath, new Date(), new Date(Date.now() + 1000))
            const invalid = await Effect.runPromiseExit(reader.read())
            expect(Exit.isFailure(invalid)).toBe(true)
            expect(reader.currentProjection()).toBeNull()
            expect(() => encryptSecret('after')).toThrowError(
                'Failed to encrypt data'
            )

            writeProjection(
                projectionPath,
                projection({ generation: 2, purposes: null })
            )
            utimesSync(projectionPath, new Date(), new Date(Date.now() + 2000))
            await expect(Effect.runPromise(secret.get())).resolves.toBeNull()
            expect(reader.currentProjection()).not.toBeNull()
            expect(() => encryptSecret('after')).toThrowError(
                'Failed to encrypt data'
            )
        } finally {
            bindEncryptionRoot(() => null)
            await module.close()
        }
    })

    it('fails prefer column sealing closed after a seen projection disappears', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'prefer',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: join(dir, 'data', 'local.db'),
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            }),
            identityReader(projectionPath)
        )
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            const snapshot =
                module.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)
            await Effect.runPromise(snapshot.refresh())
            expect(snapshot.current()).not.toBeNull()
            registerSchemaCodecs()
            expect(encryptSecret('before').startsWith('enc:v1:')).toBe(true)

            rmSync(projectionPath)
            await expect(Effect.runPromise(secret.get())).resolves.toBeNull()
            expect(() => encryptSecret('after')).toThrowError(
                'Failed to encrypt data'
            )
        } finally {
            bindEncryptionRoot(() => null)
            await module.close()
        }
    })

    it('accepts legacy v2 with a one-time warning when no app role is configured', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'prefer',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: join(dir, 'data', 'local.db'),
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_ONE
            )
        } finally {
            await module.close()
        }

        const warningModule = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'off',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: join(dir, 'data', 'local.db'),
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const reader = warningModule.get<NodeSecretsProjectionReader>(
                NodeSecretsProjectionReader
            )
            const lines: string[] = []
            const capture = Logger.layer([
                Logger.make(({ message }) => {
                    lines.push(String(message))
                }),
            ])
            const first = await Effect.runPromise(
                reader.read().pipe(Effect.provide(capture))
            )
            const second = await Effect.runPromise(
                reader.read().pipe(Effect.provide(capture))
            )
            expect(first.kind).toBe('found')
            expect(second.kind).toBe('found')
            expect(lines).toEqual([
                'Node secrets projection is a legacy single-file projection; upgrade the agent to per-app v3 projections',
            ])
            expect(lines.join('\n')).not.toContain(SECRET_ONE)
            expect(lines.join('\n')).not.toContain(DATABASE_URL)
        } finally {
            await warningModule.close()
        }
    })

    it('keeps legacy v2 compatibility when SERVICE_NAME is set but NODE_CONFIG_PROJECTION_APP is absent', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        process.env.SERVICE_NAME = 'svc-health'
        writeProjection(projectionPath, projection())
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'off',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const reader = module.get<NodeSecretsProjectionReader>(
                NodeSecretsProjectionReader
            )
            const lines: string[] = []
            const capture = Logger.layer([
                Logger.make(({ message }) => {
                    lines.push(String(message))
                }),
            ])
            const read = await Effect.runPromise(
                reader.read().pipe(Effect.provide(capture))
            )
            expect(read.kind).toBe('found')
            expect(lines).toEqual([
                'Node secrets projection is a legacy single-file projection; upgrade the agent to per-app v3 projections',
            ])
        } finally {
            await module.close()
        }
    })

    it('reads a v3 per-app projection from the module provider when the app role is set', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        process.env.NODE_CONFIG_PROJECTION_APP = 'identity'
        writeProjection(projectionPath, appProjection('identity'))
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'prefer',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const reader = module.get<NodeSecretsProjectionReader>(
                NodeSecretsProjectionReader
            )
            const read = await Effect.runPromise(reader.read())
            expect(read.kind).toBe('found')
            if (read.kind !== 'found') throw new Error('expected found')
            expect(read.projection).toMatchObject({
                v: 3,
                app: 'identity',
            })
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('claim'))).toBe(
                SECRET_ONE
            )
            expect(await Effect.runPromise(purposes.get('sso'))).toBe(
                PURPOSE_KEYS.sso
            )
            expect(await Effect.runPromise(purposes.get('sso-legacy'))).toBe(
                PURPOSE_KEYS['sso-legacy']
            )
            expect(await Effect.runPromise(purposes.get('workload'))).toBeNull()
            expect(await Effect.runPromise(purposes.get('ingress'))).toBeNull()
        } finally {
            await module.close()
        }
    })

    it('boots a projection-source v3 runtime app and maps only its purposes', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        const localPath = join(dir, 'data', 'local.db')
        process.env.NODE_CONFIG_PROJECTION_APP = 'runtime'
        writeProjection(projectionPath, appProjection('runtime'))
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'projection',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: localPath,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            }),
            appIdentityReader(projectionPath, 'runtime')
        )
        try {
            const secret = module.get<PlatformSecretShape>(PlatformSecret)
            expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)
            const purposes = module.get<PurposeSecretsShape>(PurposeSecrets)
            expect(await Effect.runPromise(purposes.get('workload'))).toBe(
                PURPOSE_KEYS.workload
            )
            expect(await Effect.runPromise(purposes.get('backup'))).toBe(
                PURPOSE_KEYS.backup
            )
            expect(await Effect.runPromise(purposes.get('sso'))).toBeNull()
            expect(
                await Effect.runPromise(purposes.get('sso-legacy'))
            ).toBeNull()
            expect(await Effect.runPromise(purposes.get('ingress'))).toBeNull()
            expect(existsSync(localPath)).toBe(false)
        } finally {
            await module.close()
        }
    })

    it('fails closed on a v3 projection missing a required app purpose or carrying a cross-purpose key', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        process.env.NODE_CONFIG_PROJECTION_APP = 'identity'
        const missing = appProjection('identity')
        delete (missing.purposes as unknown as Record<string, unknown>)[
            'sso-legacy'
        ]
        writeProjection(projectionPath, missing)
        const missingModule = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'prefer',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const reader = missingModule.get<NodeSecretsProjectionReader>(
                NodeSecretsProjectionReader
            )
            await expect(
                Effect.runPromise(reader.read())
            ).rejects.toMatchObject({
                _tag: 'LocalDatabaseError',
                reason: expect.stringContaining('purposes.sso-legacy'),
            })
        } finally {
            await missingModule.close()
        }

        const cross = appProjection('identity', {
            purposes: {
                ...appPurposeRings('identity'),
                workload: {
                    current: PURPOSE_KEYS.workload,
                    previous: [],
                },
            },
        })
        writeProjection(projectionPath, cross)
        const crossModule = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'prefer',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const reader = crossModule.get<NodeSecretsProjectionReader>(
                NodeSecretsProjectionReader
            )
            await expect(
                Effect.runPromise(reader.read())
            ).rejects.toMatchObject({
                _tag: 'LocalDatabaseError',
                reason: expect.stringContaining('purposes.workload'),
            })
        } finally {
            await crossModule.close()
        }
    })

    it('fails closed on an app mismatch and on an invalid NODE_CONFIG_PROJECTION_APP', async () => {
        const dir = tempDir()
        const projectionPath = join(dir, 'node-secrets.json')
        process.env.NODE_CONFIG_PROJECTION_APP = 'runtime'
        writeProjection(projectionPath, appProjection('identity'))
        const mismatchModule = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'prefer',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_CONFIG_PROJECTION_PATH: projectionPath,
            })
        )
        try {
            const reader = mismatchModule.get<NodeSecretsProjectionReader>(
                NodeSecretsProjectionReader
            )
            await expect(
                Effect.runPromise(reader.read())
            ).rejects.toMatchObject({
                _tag: 'LocalDatabaseError',
                reason: expect.stringContaining('mismatch'),
            })
        } finally {
            await mismatchModule.close()
        }

        process.env.NODE_CONFIG_PROJECTION_APP = 'not-a-role'
        await expect(
            boot(
                envFor(dir, {
                    NODE_CONFIG_SOURCE: 'prefer',
                    NODE_LOCAL_DB_ENABLED: false,
                    NODE_CONFIG_PROJECTION_PATH: projectionPath,
                })
            )
        ).rejects.toThrow(/Invalid NODE_CONFIG_PROJECTION_APP/)
    })

    it('projection-mode admin records omit the platform secret on read and write', async () => {
        const config = {
            nodeId: NODE_ID,
            strategy: 'local',
            setupState: 'setup_done',
            deployerVersion: '1.2.3',
            upgradedAtVersion: null,
            databaseUrl: DATABASE_URL,
            databaseProvisioning: 'local',
            meshUrlsSnapshot: [],
            swarmConfig: null,
            peerServiceToken: null,
            peerServiceTokenExpiresAt: null,
            platformSecret: SECRET_ONE,
            platformSecretUpdatedAt: '2026-12-14T00:00:00.000Z',
            platformSecretGeneration: 2,
            platformSecretPrevious: [{ generation: 1, value: SECRET_TWO }],
            scanConfig: null,
            mesh: null,
            postSetupFlags: null,
            configuredAt: '2026-12-14T00:00:00.000Z',
            updatedAt: '2026-12-14T00:00:00.000Z',
        }
        const record = { agentId: 'node-agent-a', configured: true, config }
        const call = vi.fn((_path: unknown, _input: unknown) =>
            Promise.resolve(record)
        )
        const records = agentNodeRecords({
            door: 'admin',
            link: { call },
            omitPlatformSecret: true,
        })
        const row = await Effect.runPromise(records.read())
        expect(row).toMatchObject({
            nodeId: NODE_ID,
            platformSecret: null,
            platformSecretUpdatedAt: null,
            platformSecretGeneration: 2,
            platformSecretPrevious: [],
        })
        const written = await Effect.runPromise(records.write(row as never))
        expect(written).toMatchObject({
            platformSecret: null,
            platformSecretUpdatedAt: null,
            platformSecretGeneration: 2,
            platformSecretPrevious: [],
        })
        const patch = call.mock.calls.at(-1)?.[1] as Record<string, unknown>
        for (const key of [
            'platformSecret',
            'platformSecretUpdatedAt',
            'platformSecretGeneration',
            'platformSecretPrevious',
        ]) {
            expect(patch).not.toHaveProperty(key)
        }
    })

    it('exposes the admin-only legacy backup root ring and empty without an admin socket', async () => {
        expect(
            legacyBackupRootAccepted({
                platformSecret: SECRET_ONE,
                platformSecretPrevious: [
                    { generation: 2, value: SECRET_TWO },
                    { generation: 1, value: SECRET_ONE },
                    { generation: 0, value: '   ' },
                ],
            })
        ).toEqual([SECRET_ONE, SECRET_TWO])
        expect(legacyBackupRootAccepted(null)).toEqual([])
        expect(
            legacyBackupRootAccepted({
                platformSecret: '   ',
                platformSecretPrevious: [{ generation: 1, value: '' }],
            })
        ).toEqual([])

        const dir = tempDir()
        const module = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'off',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: join(dir, 'data', 'local.db'),
            })
        )
        try {
            const root = module.get<LegacyBackupRootShape>(LegacyBackupRoot)
            await expect(Effect.runPromise(root.accepted())).resolves.toEqual(
                []
            )
        } finally {
            await module.close()
        }

        process.env.NODE_AGENT_ADMIN_SOCKET = join(
            tmpdir(),
            'no-such-node-agent-admin.sock'
        )
        const socketModule = await boot(
            envFor(dir, {
                NODE_CONFIG_SOURCE: 'off',
                NODE_LOCAL_DB_ENABLED: false,
                NODE_LOCAL_DB_PATH: join(dir, 'data', 'local.db'),
            })
        )
        try {
            const root =
                socketModule.get<LegacyBackupRootShape>(LegacyBackupRoot)
            await expect(Effect.runPromise(root.accepted())).resolves.toEqual(
                []
            )
        } finally {
            await socketModule.close()
        }
    })
})
