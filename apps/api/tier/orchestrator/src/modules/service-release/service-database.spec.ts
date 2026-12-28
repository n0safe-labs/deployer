import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DB_SERVICES,
    resolvePlatformDbUrl,
    type ManagedGlobalDbEnv,
} from '@deployer/env'
import { PLATFORM_SERVICE_CATALOG } from '@deployer/release'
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
    ServiceReleaseError,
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
            if (failure !== undefined) return Effect.fail(failure)
            if (sql.startsWith('SELECT 1 FROM pg_roles'))
                return Effect.succeed({ rows: input.roles })
            if (sql.startsWith('SELECT 1 FROM pg_database'))
                return Effect.succeed({ rows: input.databases })
            return Effect.succeed({ rows: [] })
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
        ).toEqual({ role: 'identity', database: 'identity_db', password: 'p@ss' })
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

    it('accepts a non-DbService label such as jobs and parses the global URL', () => {
        expect(
            planServiceDatabaseSetup(
                'jobs',
                'postgresql://deployer:jobs%40pw@global-db:5432/deployer'
            )
        ).toEqual({
            role: 'deployer',
            database: 'deployer',
            password: 'jobs@pw',
        })
        expect(() => planServiceDatabaseSetup('jobs', 'not a url')).toThrow(
            /Service 'jobs'/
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

        await Effect.runPromise(ensureServiceDatabase(client, setup))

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

        await Effect.runPromise(ensureServiceDatabase(client, setup))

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
            Effect.runPromise(ensureServiceDatabase(client, setup))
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

        await expect(
            Effect.runPromise(ensureServiceDatabase(client, setup))
        ).rejects.toThrow('statement failed with 42501')
    })
})

describe('planServiceDatabaseBootstrap', () => {
    const allServices = [
        'identity',
        'project',
        'runtime',
        'fleet',
        'health',
    ] as const

    it('plans every database owner in catalog order', () => {
        expect(
            planServiceDatabaseBootstrap({
                selected: allServices,
                hasMigrations: () => true,
            })
        ).toEqual({
            ok: true,
            services: [
                'health',
                'identity',
                'project',
                'fleet',
                'runtime',
            ],
        })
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
                selected: ['jobs'],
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

describe('platform database plan', () => {
    const global: ManagedGlobalDbEnv = {
        enabled: false,
        host: 'global-db',
        port: 5432,
        user: 'deployer',
        password: 'g-pass',
        name: 'deployer',
        image: 'postgres:16-alpine',
    }

    it('resolves role platform, database platform_db and the decoded password', () => {
        const url = resolvePlatformDbUrl(
            {
                PLATFORM_DB_PASSWORD: 'p@ss/word',
            },
            global
        )
        expect(planServiceDatabaseSetup('platform', url)).toEqual({
            role: 'platform',
            database: 'platform_db',
            password: 'p@ss/word',
        })
    })
})

describe('ServiceDatabaseProvisioner mandatory selection and bootstrap', () => {
    const environment = {
        get: () => undefined,
    } as unknown as EnvService
    const managedValues: Record<string, string> = {
        MANAGED_GLOBAL_DB_ENABLED: 'true',
        MANAGED_GLOBAL_DB_HOST: 'global-db',
        MANAGED_GLOBAL_DB_PORT: '5432',
        MANAGED_GLOBAL_DB_USER: 'deployer',
        MANAGED_GLOBAL_DB_PASSWORD: 'managed-pw',
        MANAGED_GLOBAL_DB_NAME: 'deployer',
    }
    const managedEnvironment = {
        get: (key: string) => managedValues[key],
    } as unknown as EnvService
    const nodeConfig = {
        find: () => Effect.succeed(null),
    } as unknown as LocalNodeConfig['Service']
    const configuredNodeConfig = {
        find: () =>
            Effect.succeed({
                databaseProvisioning: 'external',
                databaseUrl:
                    'postgresql://admin:admin-pw@global-db:5432/deployer',
            }),
    } as unknown as LocalNodeConfig['Service']

    const withEnv = async (
        vars: Readonly<Record<string, string | undefined>>,
        run: () => Promise<void>
    ): Promise<void> => {
        const previous = new Map<string, string | undefined>()
        for (const key of Object.keys(vars)) previous.set(key, process.env[key])
        try {
            for (const [key, value] of Object.entries(vars)) {
                if (value === undefined) Reflect.deleteProperty(process.env, key)
                else process.env[key] = value
            }
            await run()
        } finally {
            for (const [key, value] of previous) {
                if (value === undefined) Reflect.deleteProperty(process.env, key)
                else process.env[key] = value
            }
        }
    }

    it('selected returns every database-owning service in catalog order', async () => {
        const provisioner = new ServiceDatabaseProvisioner.live(
            environment,
            nodeConfig
        )
        const selected = await Effect.runPromise(provisioner.selected())
        const catalogOrder = PLATFORM_SERVICE_CATALOG.filter(
            (entry) =>
                entry.database &&
                (DB_SERVICES as readonly string[]).includes(entry.name)
        ).map((entry) => entry.name)
        const expected = [
            ...catalogOrder,
            ...DB_SERVICES.filter(
                (service) => !catalogOrder.includes(service)
            ),
        ]
        expect(selected).toEqual(expected)
        expect(selected).toHaveLength(DB_SERVICES.length)
        expect(new Set(selected)).toEqual(new Set(DB_SERVICES))
    })

    it('skips bootstrap when the node configuration row is absent', async () => {
        const provisioner = new ServiceDatabaseProvisioner.live(
            environment,
            nodeConfig
        )

        await expect(
            Effect.runPromise(provisioner.bootstrap())
        ).resolves.toEqual({ skipped: true, services: [] })
    })

    it('provisions every selected service then platform_db unconditionally', async () => {
        const provisioner = new ServiceDatabaseProvisioner.live(
            environment,
            configuredNodeConfig
        )
        const selected = await Effect.runPromise(provisioner.selected())
        const calls: string[] = []
        vi.spyOn(provisioner, 'ensure').mockImplementation((service) =>
            Effect.sync(() => {
                calls.push(`ensure:${service}`)
            })
        )
        vi.spyOn(provisioner, 'migrate').mockImplementation((service) =>
            Effect.sync(() => {
                calls.push(`migrate:${service}`)
            })
        )
        const platformDatabase = vi
            .spyOn(provisioner, 'platformDatabase')
            .mockImplementation(() =>
                Effect.sync(() => {
                    calls.push('platform')
                })
            )

        const result = await Effect.runPromise(provisioner.bootstrap())

        expect(result).toEqual({ skipped: false, services: selected })
        expect(calls).toEqual([
            ...selected.flatMap((service) => [
                `ensure:${service}`,
                `migrate:${service}`,
            ]),
            'platform',
        ])
        expect(platformDatabase).toHaveBeenCalledTimes(1)
    })

    it('platformDatabase fails with UPGRADE_PLATFORM_DB_PASSWORD_MISSING without a mode gate', async () => {
        await withEnv(
            {
                PLATFORM_DB_URL: undefined,
                PLATFORM_DB_PASSWORD: undefined,
            },
            async () => {
                const find = vi.fn(() =>
                    Effect.fail(new Error('node config should not be read'))
                )
                const provisioner = new ServiceDatabaseProvisioner.live(
                    managedEnvironment,
                    { find } as unknown as LocalNodeConfig['Service']
                )

                const error = await Effect.runPromise(
                    Effect.flip(provisioner.platformDatabase())
                )

                expect(error.code).toBe(
                    'UPGRADE_PLATFORM_DB_PASSWORD_MISSING'
                )
                expect(error.service).toBe('platform')
                expect(find).not.toHaveBeenCalled()
            }
        )
    })

    it('platformDatabase fails with UPGRADE_DB_ADMIN_URL_MISSING when node config is absent', async () => {
        await withEnv(
            {
                PLATFORM_DB_URL: undefined,
                PLATFORM_DB_PASSWORD: 'platform-pw',
            },
            async () => {
                const provisioner = new ServiceDatabaseProvisioner.live(
                    managedEnvironment,
                    nodeConfig
                )

                const error = await Effect.runPromise(
                    Effect.flip(provisioner.platformDatabase())
                )

                expect(error.code).toBe('UPGRADE_DB_ADMIN_URL_MISSING')
                expect(error.service).toBe('platform')
            }
        )
    })

    it('platformDatabase maps an unparseable platform URL to UPGRADE_PLATFORM_DB_SETUP_FAILED', async () => {
        await withEnv(
            {
                PLATFORM_DB_URL: 'not a url',
                PLATFORM_DB_PASSWORD: undefined,
            },
            async () => {
                const provisioner = new ServiceDatabaseProvisioner.live(
                    environment,
                    configuredNodeConfig
                )

                const error = await Effect.runPromise(
                    Effect.flip(provisioner.platformDatabase())
                )

                expect(error.code).toBe('UPGRADE_PLATFORM_DB_SETUP_FAILED')
                expect(error.service).toBe('platform')
            }
        )
    })

    it('platformDatabase ensures role platform and platform_db then migrates with no prune', async () => {
        await withEnv(
            {
                PLATFORM_DB_URL: undefined,
                PLATFORM_DB_PASSWORD: 'platform-pw',
            },
            async () => {
                const queries: Query[] = []
                const client: SqlClient = {
                    query: (sql, params) => {
                        queries.push({ sql, params })
                        return Effect.succeed({ rows: [] })
                    },
                }
                let migrated = false
                class FakeProvisioner extends ServiceDatabaseProvisioner.live {
                    constructor() {
                        super(managedEnvironment, configuredNodeConfig)
                    }

                    protected override adminSql<A, E>(
                        _adminUrl: string,
                        _label: string,
                        run: (client: SqlClient) => Effect.Effect<A, E>
                    ): Effect.Effect<A, E> {
                        return run(client)
                    }

                    protected override migratePlatformDatabase(): Effect.Effect<
                        void,
                        ServiceReleaseError
                    > {
                        return Effect.sync(() => {
                            migrated = true
                        })
                    }
                }

                await Effect.runPromise(
                    new FakeProvisioner().platformDatabase()
                )

                expect(migrated).toBe(true)
                expect(queries.map((query) => query.sql)).toEqual([
                    'SELECT 1 FROM pg_roles WHERE rolname = $1',
                    `CREATE ROLE "platform" LOGIN PASSWORD 'platform-pw'`,
                    `ALTER ROLE "platform" WITH LOGIN PASSWORD 'platform-pw'`,
                    'SELECT 1 FROM pg_database WHERE datname = $1',
                    `CREATE DATABASE "platform_db" OWNER "platform"`,
                    `GRANT CONNECT ON DATABASE "platform_db" TO "platform"`,
                ])
            }
        )
    })
})

describe('ServiceDatabaseProvisioner.adminDatabaseUrl', () => {
    const environment = {
        get: () => undefined,
    } as unknown as EnvService

    const provisioner = (row: unknown) =>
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
                provisioner({
                    databaseProvisioning: 'external',
                    databaseUrl: url,
                }).adminDatabaseUrl()
            )
        ).resolves.toBe(url)
    })

    it('uses the persisted URL for a locally-provisioned database too', async () => {
        const url = 'postgresql://deployer:secret@deployer-postgres:5432/deployer'
        await expect(
            Effect.runPromise(
                provisioner({
                    databaseProvisioning: 'local',
                    databaseUrl: url,
                }).adminDatabaseUrl()
            )
        ).resolves.toBe(url)
    })

    it('resolves a service database URL from its env credentials', async () => {
        const savedUrl = process.env.SERVICE_DB_IDENTITY_URL
        const savedPassword = process.env.SERVICE_DB_IDENTITY_PASSWORD
        delete process.env.SERVICE_DB_IDENTITY_URL
        process.env.SERVICE_DB_IDENTITY_PASSWORD = 'identity-pw'
        try {
            const provisioner = new ServiceDatabaseProvisioner.live(
                {
                    get: (key: string) =>
                        key === 'MANAGED_GLOBAL_DB_HOST'
                            ? 'global-db'
                            : key === 'MANAGED_GLOBAL_DB_PORT'
                              ? 5432
                              : undefined,
                } as unknown as EnvService,
                { find: () => Effect.succeed(null) } as unknown as LocalNodeConfig['Service']
            )
            await expect(
                Effect.runPromise(provisioner.serviceDatabaseUrl('identity'))
            ).resolves.toBe(
                'postgresql://identity:identity-pw@global-db:5432/identity_db'
            )
        } finally {
            if (savedUrl === undefined)
                delete process.env.SERVICE_DB_IDENTITY_URL
            else process.env.SERVICE_DB_IDENTITY_URL = savedUrl
            if (savedPassword === undefined)
                delete process.env.SERVICE_DB_IDENTITY_PASSWORD
            else process.env.SERVICE_DB_IDENTITY_PASSWORD = savedPassword
        }
    })

    it('is null when reading the row fails', async () => {
        const failing = new ServiceDatabaseProvisioner.live(environment, {
            find: () => Effect.fail(new Error('local database is locked')),
        } as unknown as LocalNodeConfig['Service'])

        await expect(
            Effect.runPromise(failing.adminDatabaseUrl())
        ).resolves.toBeNull()
    })
})
