import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { LocalDatabaseError, type NodeConfigRow } from '@deployer/node-state'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    ensureServiceDatabase,
    planServiceDatabaseBootstrap,
    planServiceDatabaseQueries,
    planServiceDatabaseSetup,
    quoteIdentifier,
    quoteLiteral,
    ServiceDatabaseProvisioner,
    type ServiceDatabaseSetup,
    type ServiceDatabaseQueries,
    type SqlClient,
} from './service-database'

const setup: ServiceDatabaseSetup = {
    role: 'identity',
    database: 'identity_db',
    password: 'p@ss',
}

type Query = {
    readonly sql: string
    readonly params: readonly unknown[] | undefined
}

const sqlError = (code: string): Error =>
    Object.assign(new Error(`statement failed with ${code}`), { code })

const fakeClient = (input: {
    readonly roles: readonly unknown[]
    readonly databases: readonly unknown[]
    readonly failOn?: ReadonlyMap<string, Error>
}): { readonly client: SqlClient; readonly queries: Query[] } => {
    const queries: Query[] = []
    const client: SqlClient = {
        query: (sql, params) => {
            queries.push({ sql, params })
            const failure = input.failOn?.get(sql)
            if (failure !== undefined) return Promise.reject(failure)
            if (sql.startsWith('SELECT 1 FROM pg_roles'))
                return Promise.resolve({ rows: input.roles })
            if (sql.startsWith('SELECT 1 FROM pg_database'))
                return Promise.resolve({ rows: input.databases })
            return Promise.resolve({ rows: [] })
        },
    }
    return { client, queries }
}

describe('quoteIdentifier', () => {
    it('double-quotes and doubles embedded quotes', () => {
        expect(quoteIdentifier('identity')).toBe('"identity"')
        expect(quoteIdentifier('we"ird')).toBe('"we""ird"')
    })
})

describe('quoteLiteral', () => {
    it('single-quotes and doubles embedded quotes', () => {
        expect(quoteLiteral("o'brien")).toBe("'o''brien'")
    })

    it('neutralizes an injection attempt', () => {
        expect(quoteLiteral("'; DROP TABLE users; --")).toBe(
            "'''; DROP TABLE users; --'"
        )
    })

    it('rejects a NUL byte', () => {
        expect(() => quoteLiteral('a\u0000b')).toThrow(/NUL/)
    })
})

describe('planServiceDatabaseSetup', () => {
    it('reads the role, database and decoded password from the URL', () => {
        expect(
            planServiceDatabaseSetup(
                'identity',
                'postgresql://identity:p%40ss@global-db:5432/identity_db'
            )
        ).toEqual({
            role: 'identity',
            database: 'identity_db',
            password: 'p@ss',
        })
    })

    it('refuses a URL with no user', () => {
        expect(() =>
            planServiceDatabaseSetup(
                'identity',
                'postgresql://:pw@global-db:5432/identity_db'
            )
        ).toThrow(/no user/)
    })

    it('refuses a URL with no password', () => {
        expect(() =>
            planServiceDatabaseSetup(
                'identity',
                'postgresql://identity@global-db:5432/identity_db'
            )
        ).toThrow(/no password/)
    })

    it('refuses a URL with no database name', () => {
        expect(() =>
            planServiceDatabaseSetup(
                'identity',
                'postgresql://identity:pw@global-db:5432/'
            )
        ).toThrow(/no database name/)
    })

    it('refuses something that is not a URL without echoing it', () => {
        expect(() => planServiceDatabaseSetup('identity', 'not a url')).toThrow(
            /not a valid URL/
        )
    })
})

describe('planServiceDatabaseQueries', () => {
    it('plans the exact role and database statements', () => {
        const queries: ServiceDatabaseQueries = planServiceDatabaseQueries({
            role: 'id"x',
            database: 'db"x',
            password: "p'w",
        })

        expect(queries.existsRole).toEqual({
            sql: 'SELECT 1 FROM pg_roles WHERE rolname = $1',
            params: ['id"x'],
        })
        expect(queries.createRole).toBe(
            `CREATE ROLE "id""x" LOGIN PASSWORD 'p''w'`
        )
        expect(queries.alterRole).toBe(
            `ALTER ROLE "id""x" WITH LOGIN PASSWORD 'p''w'`
        )
        expect(queries.existsDatabase).toEqual({
            sql: 'SELECT 1 FROM pg_database WHERE datname = $1',
            params: ['db"x'],
        })
        expect(queries.createDatabase).toBe(
            `CREATE DATABASE "db""x" OWNER "id""x"`
        )
        expect(queries.grantConnect).toBe(
            `GRANT CONNECT ON DATABASE "db""x" TO "id""x"`
        )
    })
})

describe('ensureServiceDatabase', () => {
    it('creates the role and database when neither exists', async () => {
        const { client, queries } = fakeClient({ roles: [], databases: [] })

        await ensureServiceDatabase(client, setup)

        expect(queries.map((query) => query.sql)).toEqual([
            'SELECT 1 FROM pg_roles WHERE rolname = $1',
            `CREATE ROLE "identity" LOGIN PASSWORD 'p@ss'`,
            `ALTER ROLE "identity" WITH LOGIN PASSWORD 'p@ss'`,
            'SELECT 1 FROM pg_database WHERE datname = $1',
            `CREATE DATABASE "identity_db" OWNER "identity"`,
            `GRANT CONNECT ON DATABASE "identity_db" TO "identity"`,
        ])
    })

    it('only converges the password and the grant when they already exist', async () => {
        const { client, queries } = fakeClient({
            roles: [{ role: 'identity' }],
            databases: [{ name: 'identity_db' }],
        })

        await ensureServiceDatabase(client, setup)

        expect(queries.map((query) => query.sql)).toEqual([
            'SELECT 1 FROM pg_roles WHERE rolname = $1',
            `ALTER ROLE "identity" WITH LOGIN PASSWORD 'p@ss'`,
            'SELECT 1 FROM pg_database WHERE datname = $1',
            `GRANT CONNECT ON DATABASE "identity_db" TO "identity"`,
        ])
    })

    it('treats duplicate SQLSTATEs as success', async () => {
        const { client } = fakeClient({
            roles: [],
            databases: [],
            failOn: new Map([
                [
                    `CREATE ROLE "identity" LOGIN PASSWORD 'p@ss'`,
                    sqlError('42710'),
                ],
                [
                    `ALTER ROLE "identity" WITH LOGIN PASSWORD 'p@ss'`,
                    sqlError('42P07'),
                ],
                [
                    `CREATE DATABASE "identity_db" OWNER "identity"`,
                    sqlError('42P04'),
                ],
            ]),
        })

        await expect(
            ensureServiceDatabase(client, setup)
        ).resolves.toBeUndefined()
    })

    it('rethrows any other error', async () => {
        const { client } = fakeClient({
            roles: [],
            databases: [],
            failOn: new Map([
                [
                    `CREATE ROLE "identity" LOGIN PASSWORD 'p@ss'`,
                    sqlError('42501'),
                ],
            ]),
        })

        await expect(ensureServiceDatabase(client, setup)).rejects.toThrow(
            'statement failed with 42501'
        )
    })
})

describe('planServiceDatabaseBootstrap', () => {
    it('plans the selected database owners in catalog order', () => {
        expect(
            planServiceDatabaseBootstrap({
                selected: ['health'],
                hasMigrations: () => true,
            })
        ).toEqual({ ok: true, services: ['health'] })
    })

    it('is empty when no service is selected', () => {
        expect(
            planServiceDatabaseBootstrap({
                selected: [],
                hasMigrations: () => false,
            })
        ).toEqual({ ok: true, services: [] })
    })

    it('ignores a selected service that owns no database', () => {
        expect(
            planServiceDatabaseBootstrap({
                selected: ['bff'],
                hasMigrations: () => false,
            })
        ).toEqual({ ok: true, services: [] })
    })

    it('fails naming the selected ready service with no migrations', () => {
        const result = planServiceDatabaseBootstrap({
            selected: ['health'],
            hasMigrations: () => false,
        })

        expect(result).toMatchObject({
            ok: false,
            code: 'UPGRADE_SERVICE_MIGRATION_MISSING',
            service: 'health',
        })
        if (result.ok) return
        expect(result.reason).toContain('health')
    })
})

describe('ServiceDatabaseProvisioner.adminDatabaseUrl', () => {
    const environment = {
        get: () => undefined,
    } as unknown as EnvService

    const rowFixture = (
        overrides: Partial<NodeConfigRow> = {}
    ): NodeConfigRow => ({
        id: 1,
        nodeId: 'n1',
        strategy: 'local',
        setupState: 'setup_done',
        deployerVersion: null,
        upgradedAtVersion: null,
        meshUrlsSnapshot: null,
        databaseUrl: null,
        databaseProvisioning: null,
        configuredAt: null,
        peerServiceToken: null,
        peerServiceTokenExpiresAt: null,
        updatedAt: '2026-01-01T00:00:00.000Z',
        platformSecret: null,
        platformSecretUpdatedAt: null,
        platformSecretGeneration: 1,
        platformSecretPrevious: null,
        scanConfig: null,
        postSetupFlags: null,
        swarmConfig: null,
        ...overrides,
    })

    const provisioner = (row: NodeConfigRow | null) =>
        new ServiceDatabaseProvisioner.live(environment, {
            find: () => Effect.succeed(row),
        } as unknown as LocalNodeConfig['Service'])

    it('is null when this node has no configuration row', async () => {
        await expect(
            Effect.runPromise(provisioner(null).adminDatabaseUrl())
        ).resolves.toBeNull()
    })

    it('is the configured external URL', async () => {
        const url = 'postgresql://admin:secret@db:5432/deployer'
        await expect(
            Effect.runPromise(
                provisioner(
                    rowFixture({
                        databaseProvisioning: 'external',
                        databaseUrl: url,
                    })
                ).adminDatabaseUrl()
            )
        ).resolves.toBe(url)
    })

    it('is null when reading the row fails', async () => {
        const failing = new ServiceDatabaseProvisioner.live(environment, {
            find: () =>
                Effect.fail(
                    new LocalDatabaseError({
                        operation: 'find node_config',
                        reason: 'local database is locked',
                    })
                ),
        } as unknown as LocalNodeConfig['Service'])

        await expect(
            Effect.runPromise(failing.adminDatabaseUrl())
        ).resolves.toBeNull()
    })
})
