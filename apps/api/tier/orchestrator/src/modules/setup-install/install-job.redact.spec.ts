import { describe, expect, it } from 'vitest'

import {
    REDACTED,
    redactDatabaseUrl,
    redactSecrets,
    secretsOf,
} from './install-job.redact'

describe('redactSecrets', () => {
    it('removes every occurrence of a known secret', () => {
        const out = redactSecrets(
            'pw=hunter2hunter2 and again hunter2hunter2',
            ['hunter2hunter2']
        )
        expect(out).toBe(`pw=${REDACTED} and again ${REDACTED}`)
    })

    it('removes the longer secret whole when one contains the other', () => {
        const out = redactSecrets('value abcdef', ['abc', 'abcdef'])
        expect(out).toBe(`value ${REDACTED}`)
    })

    it('ignores empty secrets instead of mangling the text', () => {
        expect(redactSecrets('plain text', [''])).toBe('plain text')
    })

    it('removes the userinfo of a URL it was not told about', () => {
        const out = redactSecrets(
            'connect ECONNREFUSED postgres://admin:s3cret@db:5432/app',
            []
        )
        expect(out).not.toContain('s3cret')
        expect(out).toContain('db:5432/app')
    })
})

describe('secretsOf', () => {
    it('lists the admin password and the database password, raw and decoded', () => {
        const secrets = secretsOf({
            adminPassword: 'admin-pass-1',
            databaseUrl: 'postgres://u:p%40ss@db/app',
        })
        expect(secrets).toEqual(
            expect.arrayContaining(['admin-pass-1', 'p%40ss', 'p@ss'])
        )
    })

    it('copes with a database URL that does not parse', () => {
        expect(
            secretsOf({ adminPassword: 'x'.repeat(8), databaseUrl: 'nope' })
        ).toEqual(['x'.repeat(8)])
    })
})

describe('redactDatabaseUrl', () => {
    it('keeps the host and replaces the password', () => {
        const out = redactDatabaseUrl('postgres://u:topsecret@db:5432/app')
        expect(out).not.toContain('topsecret')
        expect(out).toContain('db:5432/app')
    })

    it('redacts a string that is not a URL', () => {
        expect(redactDatabaseUrl('//u:topsecret@db')).not.toContain('topsecret')
    })
})
