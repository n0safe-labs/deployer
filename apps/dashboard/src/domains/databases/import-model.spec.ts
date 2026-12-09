import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { DATABASE_IMPORT_MAX_BYTES } from '@deployer/bff-contracts/modules/databases'

import {
    base64FromBytes,
    databaseImportAccept,
    databaseImportUnavailableReason,
    formatImportSize,
    importModeLabel,
    importStatus,
    validateDatabaseImportFile,
} from './import-model'

describe('the dump-import form model', () => {
    it('accepts a SQL file for the SQL engines and an archive only for Mongo', () => {
        expect(
            validateDatabaseImportFile(
                { name: 'orders.sql', size: 1024 },
                'postgres'
            )
        ).toEqual({ ok: true })
        expect(
            validateDatabaseImportFile(
                { name: 'orders.sql', size: 1024 },
                'mysql'
            )
        ).toEqual({ ok: true })
        expect(
            validateDatabaseImportFile(
                { name: 'orders.sql', size: 1024 },
                'mongodb'
            )
        ).toMatchObject({ ok: false })
        expect(
            validateDatabaseImportFile(
                { name: 'orders.archive.gz', size: 1024 },
                'mongodb'
            )
        ).toEqual({ ok: true })
        expect(databaseImportAccept('mongodb')).toContain('.archive')
        expect(databaseImportAccept('redis')).toBe('')
    })

    it('refuses an empty, oversized, path-like or wrong-extension file', () => {
        expect(
            validateDatabaseImportFile(
                { name: 'empty.sql', size: 0 },
                'postgres'
            )
        ).toMatchObject({ ok: false, problem: expect.stringMatching(/empty/) })
        expect(
            validateDatabaseImportFile(
                { name: 'huge.sql', size: DATABASE_IMPORT_MAX_BYTES + 1 },
                'postgres'
            )
        ).toMatchObject({
            ok: false,
            problem: expect.stringMatching(/limit/),
        })
        expect(
            validateDatabaseImportFile(
                { name: '../orders.sql', size: 1024 },
                'postgres'
            )
        ).toMatchObject({ ok: false, problem: expect.stringMatching(/path/) })
        expect(
            validateDatabaseImportFile(
                { name: 'orders.zip', size: 1024 },
                'postgres'
            )
        ).toMatchObject({
            ok: false,
            problem: expect.stringMatching(/text SQL dump/),
        })
    })

    it('explains why a Redis or stopped database cannot import', () => {
        expect(
            databaseImportUnavailableReason({
                engine: 'redis',
                status: 'running',
            })
        ).toMatch(/no dump import path/)
        expect(
            databaseImportUnavailableReason({
                engine: 'postgres',
                status: 'stopped',
            })
        ).toMatch(/stopped/)
        expect(
            databaseImportUnavailableReason({
                engine: 'postgres',
                status: 'running',
            })
        ).toBeNull()
    })

    it('base64-encodes bytes larger than one fromCharCode call', () => {
        const bytes = new Uint8Array(0x8000 * 2 + 3)
        for (let index = 0; index < bytes.length; index++) {
            bytes[index] = index % 251
        }
        const encoded = base64FromBytes(bytes)
        expect(Buffer.from(encoded, 'base64').equals(Buffer.from(bytes))).toBe(
            true
        )
    })

    it('labels sizes, modes and statuses', () => {
        expect(formatImportSize(512)).toBe('512 B')
        expect(formatImportSize(2048)).toBe('2.0 KiB')
        expect(formatImportSize(2 * 1024 * 1024)).toBe('2.0 MiB')
        expect(importModeLabel('append')).toBe('Add to existing data')
        expect(importModeLabel('replace')).toBe('Replace existing data')
        expect(importStatus('running')).toEqual({
            tone: 'motion',
            word: 'Running',
        })
        expect(importStatus('failed').tone).toBe('fault')
    })
})
