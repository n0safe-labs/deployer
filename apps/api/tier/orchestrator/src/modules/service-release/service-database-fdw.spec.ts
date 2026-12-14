/**
 * Pure tests for the cross-service FDW planner. No server: the SQL text, the
 * grouping and the refusals are all values.
 */
import { describe, expect, it } from 'vitest'

import { SHARED_TABLES, type SharedTable } from '@deployer/schema'

import {
    databaseUrlFor,
    foreignServerName,
    globalDatabaseOf,
    planForeignServerQueries,
    planForeignTables,
    planImportForeignSchema,
    planLocalSelectGrant,
    planRemoteSelectGrant,
} from './service-database-fdw'

const shared = (
    table: string,
    writer: SharedTable['writer'],
    readers: readonly SharedTable['writer'][]
): SharedTable => ({
    table,
    writer,
    readers,
    reason: 'test fixture',
})

/** The three tables health reads across project and runtime. */
const healthTables: readonly SharedTable[] = [
    shared('services', 'project', ['health']),
    shared('environments', 'project', ['health']),
    shared('deployments', 'runtime', ['health']),
]

const splitOf = (...owners: string[]): ReadonlySet<string> => new Set(owners)

describe('planForeignTables', () => {
    it('groups health reads by owner and picks the split target database', () => {
        const result = planForeignTables(
            'health',
            healthTables,
            splitOf('health', 'project'),
            { globalDatabase: 'deployer' }
        )
        expect(result).toEqual({
            ok: true,
            imports: [
                {
                    owner: 'project',
                    database: 'project_db',
                    tables: ['environments', 'services'],
                },
                {
                    owner: 'runtime',
                    database: 'deployer',
                    tables: ['deployments'],
                },
            ],
        })
    })

    it('targets the global database when the owner is not split', () => {
        const result = planForeignTables(
            'health',
            healthTables,
            splitOf('health'),
            { globalDatabase: 'deployer' }
        )
        expect(result).toEqual({
            ok: true,
            imports: [
                {
                    owner: 'project',
                    database: 'deployer',
                    tables: ['environments', 'services'],
                },
                {
                    owner: 'runtime',
                    database: 'deployer',
                    tables: ['deployments'],
                },
            ],
        })
    })

    it('selects the split database in both directions', () => {
        const projectSplit = planForeignTables(
            'health',
            healthTables,
            splitOf('project'),
            { globalDatabase: 'global' }
        )
        const runtimeSplit = planForeignTables(
            'health',
            healthTables,
            splitOf('runtime'),
            { globalDatabase: 'global' }
        )
        expect(projectSplit).toMatchObject({
            ok: true,
            imports: [
                { owner: 'project', database: 'project_db' },
                { owner: 'runtime', database: 'global' },
            ],
        })
        expect(runtimeSplit).toMatchObject({
            ok: true,
            imports: [
                { owner: 'project', database: 'global' },
                { owner: 'runtime', database: 'runtime_db' },
            ],
        })
    })

    it('never imports a table the reader writes, even when it is also local', () => {
        const result = planForeignTables(
            'identity',
            [
                {
                    table: 'organization_member',
                    writer: 'identity',
                    readers: ['project'],
                    reason: 'test fixture',
                },
            ],
            splitOf('identity', 'project'),
            {
                globalDatabase: 'global_db',
                ownedTables: ['organization_member'],
            }
        )
        expect(result).toEqual({ ok: true, imports: [] })
    })

    it('refuses a table the reader already owns locally', () => {
        const result = planForeignTables(
            'health',
            healthTables,
            splitOf('health'),
            { globalDatabase: 'deployer', ownedTables: ['services'] }
        )
        expect(result).toEqual({
            ok: false,
            code: 'FOREIGN_TABLE_LOCAL_CONFLICT',
            table: 'services',
            reason: expect.stringContaining('services'),
        })
    })

    it('refuses a table the reader already has locally', () => {
        const result = planForeignTables(
            'health',
            healthTables,
            splitOf('health'),
            { globalDatabase: 'deployer', localTables: ['deployments'] }
        )
        expect(result).toMatchObject({
            ok: false,
            code: 'FOREIGN_TABLE_LOCAL_CONFLICT',
            table: 'deployments',
        })
    })

    it('never imports an infrastructure table', () => {
        const result = planForeignTables(
            'runtime',
            SHARED_TABLES,
            splitOf('runtime', 'project', 'fleet'),
            {
                globalDatabase: 'deployer',
            }
        )
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const tables = result.imports.flatMap((plan) => plan.tables)
        for (const infrastructure of [
            'local_event_outbox',
            'event_consumer_deliveries',
            'event_consumer_cursors',
            'event_consumer_dead_letters',
        ])
            expect(tables).not.toContain(infrastructure)
    })

    it('sorts and dedupes owners and tables', () => {
        const duplicated = [
            shared('services', 'project', ['health']),
            shared('services', 'project', ['health']),
            shared('environments', 'project', ['health']),
        ]
        const result = planForeignTables(
            'health',
            duplicated,
            splitOf('project'),
            {
                globalDatabase: 'global',
            }
        )
        expect(result).toEqual({
            ok: true,
            imports: [
                {
                    owner: 'project',
                    database: 'project_db',
                    tables: ['environments', 'services'],
                },
            ],
        })
    })

    it('sends a non-database writer to the global database', () => {
        const result = planForeignTables(
            'health',
            [
                shared('status_pages', 'bff', ['health']),
                shared('app_config', 'platform', ['health']),
            ],
            splitOf('health', 'bff', 'platform'),
            { globalDatabase: 'deployer' }
        )
        expect(result).toEqual({
            ok: true,
            imports: [
                {
                    owner: 'bff',
                    database: 'deployer',
                    tables: ['status_pages'],
                },
                {
                    owner: 'platform',
                    database: 'deployer',
                    tables: ['app_config'],
                },
            ],
        })
    })
})

describe('foreignServerName', () => {
    it('is stable per owner', () => {
        expect(foreignServerName('project')).toBe('fdw_project')
    })
})

describe('planForeignServerQueries', () => {
    const queries = planForeignServerQueries({
        server: foreignServerName('project'),
        host: 'db',
        port: 5432,
        database: 'project_db',
        role: 'health',
        password: "s'ecret",
    })

    it('creates the extension, the read-only server and the mapping in order', () => {
        expect(queries[0]).toBe('CREATE EXTENSION IF NOT EXISTS postgres_fdw')
        expect(queries[1]).toContain(
            'CREATE SERVER IF NOT EXISTS "fdw_project"'
        )
        expect(queries[1]).toContain("updatable 'false'")
        expect(queries[1]).toContain("dbname 'project_db'")
        expect(queries[3]).toContain(
            'CREATE USER MAPPING IF NOT EXISTS FOR "health"'
        )
        expect(queries[4]).toContain('ALTER USER MAPPING FOR "health"')
    })

    it('escapes an embedded quote in the password', () => {
        expect(queries[3]).toContain("password 's''ecret'")
        expect(queries[4]).toContain("SET password 's''ecret'")
    })

    it('quotes an identifier with an embedded quote', () => {
        const weird = planForeignServerQueries({
            server: foreignServerName('project'),
            host: 'db',
            port: 5432,
            database: 'project_db',
            role: 'we"ird',
            password: 'pw',
        })
        expect(weird[3]).toContain('FOR "we""ird"')
        expect(weird[3]).toContain("user 'we\"ird'")
    })
})

describe('grants and import', () => {
    it('quotes a table name with an embedded quote in the SELECT grant', () => {
        expect(
            planRemoteSelectGrant({ role: 'health', tables: ['we"ird'] })
        ).toEqual([
            'GRANT USAGE ON SCHEMA public TO "health"',
            'GRANT SELECT ON TABLE public."we""ird" TO "health"',
        ])
        expect(
            planLocalSelectGrant({ role: 'health', tables: ['services'] })
        ).toEqual([
            'GRANT USAGE ON SCHEMA public TO "health"',
            'GRANT SELECT ON TABLE public."services" TO "health"',
        ])
    })

    it('builds the LIMIT TO import for the planned tables', () => {
        expect(
            planImportForeignSchema({
                server: 'fdw_project',
                tables: ['services', 'environments'],
            })
        ).toBe(
            'IMPORT FOREIGN SCHEMA public LIMIT TO ("services", "environments") FROM SERVER "fdw_project" INTO public'
        )
    })
})

describe('databaseUrlFor', () => {
    it('changes only the database and keeps the credentials', () => {
        const target = databaseUrlFor(
            'postgresql://admin:top%40secret@db:5432/probe',
            'project_db'
        )
        const parsed = new URL(target)
        expect(parsed.username).toBe('admin')
        expect(parsed.password).toBe('top%40secret')
        expect(parsed.pathname).toBe('/project_db')
        expect(parsed.pathname).not.toBe('/probe')
    })

    it('throws without echoing the URL', () => {
        expect(() => databaseUrlFor('not a url', 'project_db')).toThrow(
            /not a valid URL/
        )
        try {
            databaseUrlFor('postgresql://admin:secret@db/probe', 'x')
        } catch (error) {
            expect(String(error)).not.toContain('secret')
        }
        expect(() => databaseUrlFor('::::', 'x')).toThrow(/not a valid URL/)
    })
})

describe('globalDatabaseOf', () => {
    it('reads the database name from the admin URL', () => {
        expect(
            globalDatabaseOf('postgresql://admin:secret@db:5432/deployer')
        ).toBe('deployer')
    })

    it('throws without echoing credentials', () => {
        try {
            globalDatabaseOf('postgresql://admin:secret@db')
        } catch (error) {
            expect(String(error)).not.toContain('secret')
        }
    })
})

describe('the plan carries no password', () => {
    it('serializes without a password field', () => {
        const result = planForeignTables(
            'health',
            healthTables,
            splitOf('project'),
            {
                globalDatabase: 'deployer',
            }
        )
        expect(JSON.stringify(result)).not.toContain('password')
        expect(JSON.stringify(result)).not.toContain('secret')
    })
})
