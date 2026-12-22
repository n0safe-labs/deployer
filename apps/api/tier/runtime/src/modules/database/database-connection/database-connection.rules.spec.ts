import { describe, expect, it } from 'vitest'

import {
    databaseConnectionString,
    databaseConnectionTemplate,
} from '../managed-database/managed-database.rules'

import {
    buildDatabaseConnectionHelper,
    shellQuote,
} from './database-connection.rules'

const INPUT = {
    host: 'db-acme-orders',
    port: 5432,
    databaseName: 'app',
    username: 'app',
    publicPort: null,
} as const

describe('the connection helper', () => {
    it('uses the same URL builder as the reveal, with a placeholder', () => {
        expect(
            databaseConnectionTemplate({
                engine: 'postgres',
                ...INPUT,
            })
        ).toBe('postgresql://app:<password>@db-acme-orders:5432/app')
        expect(
            databaseConnectionString({
                engine: 'postgres',
                ...INPUT,
                password: 'secret',
            })
        ).toBe('postgresql://app:secret@db-acme-orders:5432/app')
    })

    it('offers psql, a .env block and no secret', () => {
        const helper = buildDatabaseConnectionHelper({
            engine: 'postgres',
            ...INPUT,
        })
        expect(helper.commands).toEqual([
            {
                id: 'psql',
                label: 'psql',
                command: 'psql "$DATABASE_URL"',
            },
        ])
        expect(helper.envSnippet).toContain(
            "DATABASE_URL='postgresql://app:<password>@db-acme-orders:5432/app'"
        )
        expect(helper.envSnippet).toContain("DATABASE_PASSWORD='<password>'")
        expect(helper.urlTemplate).toContain('<password>')
        expect(JSON.stringify(helper)).not.toContain('secret')
        expect(helper.note).toMatch(/one-time connection reveal/)
    })

    it('names the engine client for every engine', () => {
        const cases = [
            ['mysql', 3306, 'mysql -h'],
            ['mariadb', 3306, 'mariadb -h'],
            ['mongodb', 27017, 'mongosh "$DATABASE_URL"'],
            ['redis', 6379, 'redis-cli -u "$DATABASE_URL"'],
        ] as const
        for (const [engine, port, expected] of cases) {
            const helper = buildDatabaseConnectionHelper({
                engine,
                ...INPUT,
                port,
            })
            expect(helper.commands[0]?.command).toContain(expected)
        }
    })

    it('reports the public port separately and never changes the host', () => {
        const helper = buildDatabaseConnectionHelper({
            engine: 'postgres',
            ...INPUT,
            publicPort: 15432,
        })
        expect(helper.publicPort).toBe(15432)
        expect(helper.host).toBe('db-acme-orders')
    })

    it('quotes a value that contains a single quote', () => {
        expect(shellQuote("it's")).toBe("'it'\\''s'")
    })
})
