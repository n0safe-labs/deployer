import { describe, expect, it } from 'vitest'

import { DATABASE_IMPORT_MAX_BYTES } from '@deployer/runtime-contracts'

import { MANAGED_DATABASE_OVERLAY } from '../managed-database/managed-database.rules'

import {
    MONGO_ARCHIVE_MAGIC,
    buildDatabaseImportContainer,
    databaseImportFailure,
    databaseImportPlanRefusal,
    databaseImportRefusal,
    databaseImportVolumeName,
    mongoClientConfig,
    mysqlClientOptions,
    planDatabaseImport,
    postgresPasswordFile,
    redactImportError,
    safeMysqlIdentifier,
    validateDatabaseImport,
} from './database-import.rules'

const PASSWORD = 's3cr3t-p@ss'
const SQL = 'CREATE TABLE app.orders (id integer);\n'
const SQL_BASE64 = Buffer.from(SQL).toString('base64')

function mongoArchive(compressed = false): string {
    const magic = compressed
        ? Buffer.from([0x1f, 0x8b, 0x08, 0x00])
        : Buffer.from(MONGO_ARCHIVE_MAGIC)
    return Buffer.concat([magic, Buffer.from('rest-of-archive')]).toString(
        'base64'
    )
}

describe('dump import validation', () => {
    it('accepts a bounded text SQL dump and records the base name', () => {
        const result = validateDatabaseImport('postgres', {
            filename: 'orders.sql',
            content: SQL_BASE64,
            replace: false,
            confirm: false,
        })
        expect(result).toEqual({
            ok: true,
            filename: 'orders.sql',
            sizeBytes: Buffer.byteLength(SQL),
            mode: 'append',
            archive: 'none',
        })
    })

    it('refuses a path, an empty file, bad base64 and an oversized dump', () => {
        expect(
            validateDatabaseImport('postgres', {
                filename: '../orders.sql',
                content: SQL_BASE64,
                replace: false,
                confirm: false,
            })
        ).toMatchObject({
            ok: false,
            reason: expect.stringMatching(/plain name/),
        })
        expect(
            validateDatabaseImport('postgres', {
                filename: 'empty.sql',
                content: Buffer.from('').toString('base64'),
                replace: false,
                confirm: false,
            })
        ).toMatchObject({ ok: false, reason: expect.stringMatching(/empty/) })
        expect(
            validateDatabaseImport('postgres', {
                filename: 'orders.sql',
                content: 'not base64!',
                replace: false,
                confirm: false,
            })
        ).toMatchObject({ ok: false, reason: expect.stringMatching(/base64/) })
        const huge = Buffer.alloc(DATABASE_IMPORT_MAX_BYTES + 1, 0x41).toString(
            'base64'
        )
        expect(
            validateDatabaseImport('postgres', {
                filename: 'huge.sql',
                content: huge,
                replace: false,
                confirm: false,
            })
        ).toMatchObject({ ok: false, reason: expect.stringMatching(/limit/) })
    })

    it('refuses a binary payload for a SQL engine', () => {
        const result = validateDatabaseImport('mysql', {
            filename: 'orders.sql',
            content: Buffer.from([0x00, 0x01, 0x02]).toString('base64'),
            replace: false,
            confirm: false,
        })
        expect(result).toMatchObject({
            ok: false,
            reason: expect.stringMatching(/text SQL/),
        })
    })

    it('refuses Redis with an engine-specific reason', () => {
        expect(databaseImportRefusal('redis')).toMatch(/RDB snapshot/)
        expect(databaseImportRefusal('postgres')).toBeNull()
        expect(
            validateDatabaseImport('redis', {
                filename: 'dump.rdb',
                content: SQL_BASE64,
                replace: false,
                confirm: false,
            })
        ).toMatchObject({
            ok: false,
            reason: expect.stringMatching(/RDB snapshot/),
        })
    })

    it('requires a mongodump archive for MongoDB and detects gzip', () => {
        expect(
            validateDatabaseImport('mongodb', {
                filename: 'dump.sql',
                content: SQL_BASE64,
                replace: false,
                confirm: false,
            })
        ).toMatchObject({
            ok: false,
            reason: expect.stringMatching(/mongodump archive/),
        })
        expect(
            validateDatabaseImport('mongodb', {
                filename: 'dump.archive',
                content: mongoArchive(),
                replace: false,
                confirm: false,
            })
        ).toMatchObject({ ok: true, archive: 'plain' })
        expect(
            validateDatabaseImport('mongodb', {
                filename: 'dump.archive.gz',
                content: mongoArchive(true),
                replace: false,
                confirm: false,
            })
        ).toMatchObject({ ok: true, archive: 'gzip' })
    })

    it('refuses a replacement without the explicit confirmation', () => {
        const result = validateDatabaseImport('postgres', {
            filename: 'orders.sql',
            content: SQL_BASE64,
            replace: true,
            confirm: false,
        })
        expect(result).toMatchObject({
            ok: false,
            reason: expect.stringMatching(/confirm/),
        })
        expect(
            validateDatabaseImport('postgres', {
                filename: 'orders.sql',
                content: SQL_BASE64,
                replace: true,
                confirm: true,
            })
        ).toMatchObject({ ok: true, mode: 'replace' })
    })
})

describe('the one-shot import container', () => {
    it('joins the managed-database overlay with only the temp volume', () => {
        const volumeName = databaseImportVolumeName(
            '11111111-1111-4111-8111-111111111111'
        )
        const spec = buildDatabaseImportContainer({
            database: { id: 'db-1', image: 'postgres:16-alpine' },
            executionId: '11111111-1111-4111-8111-111111111111',
            volumeName,
        })
        expect(spec.Image).toBe('postgres:16-alpine')
        expect(spec.name).toBe(
            'deployer-db-import-11111111-1111-4111-8111-111111111111'
        )
        expect(spec.HostConfig?.NetworkMode).toBe(MANAGED_DATABASE_OVERLAY)
        expect(spec.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: volumeName,
                Target: '/import',
                ReadOnly: false,
            },
        ])
        expect(spec.Entrypoint).toEqual(['/bin/sh'])
        expect(spec.Env).toBeUndefined()
        expect(JSON.stringify(spec)).not.toContain(PASSWORD)
    })
})

describe('engine import plans', () => {
    const base = {
        host: 'db-acme-orders',
        port: 5432,
        databaseName: 'app',
        username: 'app',
        password: PASSWORD,
        dumpBase64: SQL_BASE64,
    } as const

    it('runs an append psql import in one transaction from a temp file', () => {
        const plan = planDatabaseImport({
            ...base,
            engine: 'postgres',
            mode: 'append',
            archive: 'none',
        })
        expect(plan.environment).toEqual(['PGPASSFILE=/import/pgpass'])
        expect(plan.steps.map((step) => step.id)).toEqual([
            'write-dump',
            'write-pgpass',
            'import',
        ])
        const psql = plan.steps.at(-1)?.cmd ?? []
        expect(psql).toContain('--single-transaction')
        expect(psql).toContain('--file')
        expect(psql).toContain('/import/dump')
        expect(psql).toContain('ON_ERROR_STOP=1')
        expect(JSON.stringify(plan.steps.at(-1))).not.toContain(PASSWORD)
    })

    it('drops the schema first only for a confirmed replacement', () => {
        const plan = planDatabaseImport({
            ...base,
            engine: 'postgres',
            mode: 'replace',
            archive: 'none',
        })
        expect(plan.steps.map((step) => step.id)).toEqual([
            'write-dump',
            'write-pgpass',
            'replace',
            'import',
        ])
        expect(plan.steps[2]?.cmd.join(' ')).toContain('DROP SCHEMA public')
        expect(plan.steps.at(-1)?.cmd).not.toContain('--single-transaction')
    })

    it('uses the engine client, the option file and the app database', () => {
        const plan = planDatabaseImport({
            ...base,
            port: 3306,
            engine: 'mariadb',
            mode: 'append',
            archive: 'none',
        })
        expect(plan.steps.map((step) => step.id)).toEqual([
            'write-dump',
            'write-client-options',
            'import',
        ])
        const command = plan.steps.at(-1)?.cmd.join(' ') ?? ''
        expect(command).toContain('mariadb')
        expect(command).toContain('--defaults-extra-file=/import/client.cnf')
        expect(command).toContain('"$1"')
        expect(command).toContain('/import/dump')
    })

    it('uses root only for a safe MySQL replacement, and refuses an unsafe name', () => {
        const replace = planDatabaseImport({
            ...base,
            port: 3306,
            engine: 'mysql',
            mode: 'replace',
            archive: 'none',
        })
        expect(replace.steps.map((step) => step.id)).toContain('replace')
        expect(replace.steps.map((step) => step.id)).toContain(
            'write-root-options'
        )
        const replaceStep = replace.steps.find((step) => step.id === 'replace')
        expect(replaceStep?.cmd.join(' ')).toContain('DROP DATABASE')

        const unsafe = planDatabaseImport({
            ...base,
            databaseName: 'app`; DROP DATABASE mysql; --',
            port: 3306,
            engine: 'mysql',
            mode: 'replace',
            archive: 'none',
        })
        expect(databaseImportPlanRefusal(unsafe)).toMatch(/safe replace/)
        expect(unsafe.steps).toEqual([])
        expect(safeMysqlIdentifier('app')).toBe(true)
        expect(safeMysqlIdentifier('app-2')).toBe(true)
        expect(safeMysqlIdentifier('app;drop')).toBe(false)
    })

    it('restores a Mongo archive with the config file, drop only on replace', () => {
        const append = planDatabaseImport({
            ...base,
            port: 27017,
            engine: 'mongodb',
            mode: 'append',
            archive: 'gzip',
        })
        expect(append.steps.map((step) => step.id)).toEqual([
            'write-dump',
            'write-mongo-config',
            'import',
        ])
        const command = append.steps.at(-1)?.cmd.join(' ') ?? ''
        expect(command).toContain('mongorestore')
        expect(command).toContain('--archive=/import/dump')
        expect(command).toContain('--gzip')
        expect(command).not.toContain('--drop')

        const replace = planDatabaseImport({
            ...base,
            port: 27017,
            engine: 'mongodb',
            mode: 'replace',
            archive: 'plain',
        })
        expect(replace.steps.at(-1)?.cmd).toContain('--drop')
    })
})

describe('secret-safe import helpers', () => {
    it('escapes a libpq password file', () => {
        expect(
            postgresPasswordFile({
                host: 'db',
                port: 5432,
                databaseName: 'app',
                username: 'app',
                password: 'a:b\\c',
            })
        ).toBe('db:5432:app:app:a\\:b\\\\c\n')
    })

    it('quotes a MySQL option file', () => {
        const options = mysqlClientOptions({
            host: 'db',
            port: 3306,
            username: 'app',
            password: 'p"a\\ss',
        })
        expect(options).toContain('password="p\\"a\\\\ss"')
    })

    it('serialises the Mongo config with JSON-safe YAML scalars', () => {
        const config = mongoClientConfig({
            host: 'db',
            port: 27017,
            username: 'app',
            password: 'p"a\\ss',
        })
        expect(config).toContain('password: "p\\"a\\\\ss"')
        expect(config).toContain('authenticationDatabase: "admin"')
    })

    it('never puts a dump statement or password in a failure sentence', () => {
        const failure = databaseImportFailure('import', 3)
        expect(failure).toBe(
            'The import step exited with code 3. Check the database state before retrying; the dump was not reported as applied.'
        )
        expect(failure).not.toContain('CREATE TABLE')
        expect(failure).not.toContain(PASSWORD)

        const redacted = redactImportError(
            `psql failed with ${PASSWORD} while reading a dump`,
            [PASSWORD]
        )
        expect(redacted).not.toContain(PASSWORD)
        expect(redacted).toContain('[redacted]')
        expect(redacted.length).toBeLessThanOrEqual(400)
    })
})
