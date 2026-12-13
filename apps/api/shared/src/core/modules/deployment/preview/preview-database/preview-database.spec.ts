import { describe, expect, it } from 'vitest'

import {
    assertPreviewDatabaseName,
    previewDatabaseCreateCommand,
    previewDatabaseDropCommand,
    previewDatabaseRestoreCommand,
    previewDatabaseSchemaCopyCommand,
    previewDatabaseSeedStrategy,
    shouldProvisionPreviewDatabase,
} from './preview-database'

describe('preview database rules', () => {
    it('creates from template0 and drops only the named database', () => {
        expect(previewDatabaseCreateCommand('pv_api_1')).toMatchObject({
            input: 'CREATE DATABASE "pv_api_1" TEMPLATE template0;',
        })
        expect(previewDatabaseDropCommand('pv_api_1').input).toBe(
            'DROP DATABASE IF EXISTS "pv_api_1" WITH (FORCE);'
        )
    })

    it('refuses a name that could escape a shell or an identifier', () => {
        for (const name of ['pv;drop', 'PV_UPPER', 'a"b', '-leading']) {
            expect(() => assertPreviewDatabaseName(name)).toThrow(
                /not a safe preview database name/
            )
        }
        expect(() =>
            previewDatabaseSchemaCopyCommand('pv"; DROP DATABASE x; --')
        ).toThrow(/not a safe preview database name/)
    })

    it('keeps the database name out of the DDL argv (stdin only)', () => {
        const create = previewDatabaseCreateCommand('pv_api_1')
        expect(create.cmd.join(' ')).not.toContain('pv_api_1')
        expect(create.input).toContain('"pv_api_1"')
    })

    it('maps seeds to strategies; none is an empty database', () => {
        expect(previewDatabaseSeedStrategy('none')).toBe('empty')
        expect(previewDatabaseSeedStrategy('schema')).toBe('schema')
        expect(previewDatabaseSeedStrategy('latest-backup')).toBe(
            'latest-backup'
        )
    })

    it('never provisions a reused resource, and treats a seed as a database', () => {
        expect(
            shouldProvisionPreviewDatabase({
                owned: false,
                kind: 'database',
                seed: 'latest-backup',
            })
        ).toBe(false)
        expect(
            shouldProvisionPreviewDatabase({
                owned: true,
                kind: 'service',
                seed: 'schema',
            })
        ).toBe(true)
        expect(
            shouldProvisionPreviewDatabase({
                owned: true,
                kind: 'database',
                seed: 'none',
            })
        ).toBe(true)
    })

    it('restores a backup from stdin, decoding in the container', () => {
        expect(previewDatabaseRestoreCommand('pv_api_1')[2]).toContain(
            'base64 -d | pg_restore -U "$POSTGRES_USER"'
        )
    })
})
