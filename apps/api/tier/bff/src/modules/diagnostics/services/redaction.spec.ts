import { describe, expect, it } from 'vitest'

import { isSecretKey, redactConfigEntries, redactText } from './redaction'

describe('isSecretKey', () => {
    it('matches the locked key pattern', () => {
        for (const key of [
            'AWS_SECRET_ACCESS_KEY',
            'MY_API_KEY',
            'DATABASE_PASSWORD',
            'authToken',
            'Authorization',
            'session_key',
            'cookie',
            'auth',
        ]) {
            expect(isSecretKey(key), key).toBe(true)
        }
        for (const key of ['NODE_ENV', 'PORT', 'DEPLOYER_ENV', 'region']) {
            expect(isSecretKey(key), key).toBe(false)
        }
    })
})

describe('redactConfigEntries', () => {
    it('removes sentinel secrets but keeps the keys', () => {
        const sentinels = [
            'SENTINEL-SECRET-9f3a1',
            'SENTINEL-URLPASS-9f3a2',
            'SENTINEL-TOKEN-9f3a3',
        ]
        const { entries, redactedCount } = redactConfigEntries([
            {
                key: 'AWS_SECRET_ACCESS_KEY',
                value: sentinels[0] ?? '',
                source: 'process-env',
            },
            {
                key: 'DATABASE_URL',
                value: `postgres://deployer:${sentinels[1] ?? ''}@db.internal:5432/deployer`,
                source: 'process-env',
            },
            {
                key: 'SOME_TOKEN',
                value: sentinels[2] ?? '',
                source: 'process-env',
            },
            { key: 'NODE_ENV', value: 'production', source: 'process-env' },
        ])

        const serialized = JSON.stringify({ entries, redactedCount })
        for (const sentinel of sentinels) {
            expect(serialized).not.toContain(sentinel)
        }
        expect(entries.map((entry) => entry.key)).toEqual([
            'AWS_SECRET_ACCESS_KEY',
            'DATABASE_URL',
            'SOME_TOKEN',
            'NODE_ENV',
        ])
        expect(entries[0]).toMatchObject({
            value: null,
            redacted: true,
        })
        expect(entries[1]?.value).toBe(
            'postgres://deployer:[redacted]@db.internal:5432/deployer'
        )
        expect(entries[3]).toMatchObject({
            value: 'production',
            redacted: false,
        })
        expect(redactedCount).toBe(3)
    })
})

describe('redactText', () => {
    it('scrubs passwords, authorization headers and secret assignments', () => {
        const cases: [string, string][] = [
            [
                'connect failed password=SENTINEL-PASS-1a2b for user',
                'SENTINEL-PASS-1a2b',
            ],
            [
                'Authorization: Bearer SENTINEL-BEARER-1a2b',
                'SENTINEL-BEARER-1a2b',
            ],
            ['Authorization: Basic SENTINEL-BASIC-1a2b', 'SENTINEL-BASIC-1a2b'],
            ['sent Bearer SENTINEL-BEARER2-1a2b ok', 'SENTINEL-BEARER2-1a2b'],
            ['dsn=postgres://u:SENTINEL-URL-1a2b@host/db', 'SENTINEL-URL-1a2b'],
            ['api_key: SENTINEL-APIKEY-1a2b', 'SENTINEL-APIKEY-1a2b'],
            ['"token": "SENTINEL-JSON-1a2b"', 'SENTINEL-JSON-1a2b'],
        ]
        for (const [input, sentinel] of cases) {
            const out = redactText(input)
            expect(out, input).not.toContain(sentinel)
            expect(out).toContain('[redacted]')
        }
    })

    it('leaves ordinary text untouched', () => {
        expect(redactText('service started on port 3005')).toBe(
            'service started on port 3005'
        )
        expect(redactText('https://example.com/path')).toBe(
            'https://example.com/path'
        )
    })
})
