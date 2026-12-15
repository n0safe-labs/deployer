import { describe, expect, it } from 'vitest'

import {
    LogDrainValidationError,
    decodeLogDrainDeliveryCursor,
    encodeLogDrainDeliveryCursor,
    matchesLogDrainFilters,
    normalizeLogDrainFilter,
    redactAndBoundLogDrainError,
    redactLogDrainError,
    redactLogLine,
    sanitizeLogDrainHeaders,
    validateLogDrainUrl,
} from './log-drain.rules'

import type { LogDrainRecord } from './log-drain.types'

const resolvesTo =
    (...addresses: string[]) =>
    () =>
        Promise.resolve(
            addresses.map((address) => ({
                address,
                family: address.includes(':') ? 6 : 4,
            }))
        )

const record = (overrides: Partial<LogDrainRecord> = {}): LogDrainRecord => ({
    id: 'log-1',
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    serviceName: 'api',
    environment: 'production',
    level: 'info',
    message: 'Deployment started',
    phase: 'deploy',
    step: 'start_container',
    stage: 'deploy',
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

describe('log drain URL validation', () => {
    it('accepts a public https target', async () => {
        await expect(
            validateLogDrainUrl('https://logs.example.com/ingest', {
                resolve: resolvesTo('93.184.216.34'),
            })
        ).resolves.toBe('https://logs.example.com/ingest')
    })

    it('accepts http for a self-hosted collector', async () => {
        await expect(
            validateLogDrainUrl(
                'http://logs.example.com:3100/loki/api/v1/push',
                {
                    resolve: resolvesTo('93.184.216.34'),
                }
            )
        ).resolves.toContain('http://logs.example.com:3100')
    })

    it('refuses a non-http scheme', async () => {
        await expect(
            validateLogDrainUrl('ftp://logs.example.com/x', {
                resolve: resolvesTo('93.184.216.34'),
            })
        ).rejects.toBeInstanceOf(LogDrainValidationError)
    })

    it('refuses credentials embedded in the URL', async () => {
        await expect(
            validateLogDrainUrl('https://user:pass@logs.example.com/x', {
                resolve: resolvesTo('93.184.216.34'),
            })
        ).rejects.toBeInstanceOf(LogDrainValidationError)
    })

    it('refuses loopback, private, metadata and local names', async () => {
        for (const url of [
            'http://127.0.0.1:3100/x',
            'http://169.254.169.254/latest/meta-data',
            'http://10.0.0.5/x',
            'http://localhost:3100/x',
        ])
            await expect(
                validateLogDrainUrl(url, {
                    resolve: resolvesTo('127.0.0.1'),
                })
            ).rejects.toBeInstanceOf(LogDrainValidationError)
    })

    it('refuses a name resolving to a private address, and mixed answers', async () => {
        await expect(
            validateLogDrainUrl('https://logs.example.com/x', {
                resolve: resolvesTo('10.0.0.5'),
            })
        ).rejects.toBeInstanceOf(LogDrainValidationError)
        await expect(
            validateLogDrainUrl('https://logs.example.com/x', {
                resolve: resolvesTo('93.184.216.34', '192.168.1.5'),
            })
        ).rejects.toBeInstanceOf(LogDrainValidationError)
    })
})

describe('custom headers', () => {
    it('accepts non-framing headers and preserves the names', () => {
        expect(
            sanitizeLogDrainHeaders({
                'X-Scope-OrgID': 'tenant',
                'x-custom': 'value',
            })
        ).toEqual({ 'X-Scope-OrgID': 'tenant', 'x-custom': 'value' })
    })

    it('refuses a framing header, a newline and a bad name', () => {
        expect(() => sanitizeLogDrainHeaders({ Host: 'evil' })).toThrow(
            LogDrainValidationError
        )
        expect(() => sanitizeLogDrainHeaders({ 'X-Test': 'a\nb' })).toThrow(
            LogDrainValidationError
        )
        expect(() => sanitizeLogDrainHeaders({ 'bad header': 'x' })).toThrow(
            LogDrainValidationError
        )
    })
})

describe('filters', () => {
    it('matches every field with AND semantics', () => {
        const filters = normalizeLogDrainFilter({
            projectId: 'project-1',
            serviceId: 'service-1',
            environment: 'Production',
            minLevel: 'info',
            textPattern: 'deploy',
        })
        expect(matchesLogDrainFilters(record(), filters)).toBe(true)
        expect(
            matchesLogDrainFilters(record({ serviceId: 'other' }), filters)
        ).toBe(false)
        expect(
            matchesLogDrainFilters(record({ environment: 'qa' }), filters)
        ).toBe(false)
        expect(
            matchesLogDrainFilters(record({ level: 'debug' }), filters)
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                record({
                    message: 'plain',
                    phase: null,
                    step: null,
                    stage: null,
                    serviceName: null,
                }),
                filters
            )
        ).toBe(false)
    })

    it('lets every level through at debug and no text filter through at null', () => {
        const filters = normalizeLogDrainFilter({ minLevel: 'debug' })
        expect(
            matchesLogDrainFilters(record({ level: 'debug' }), filters)
        ).toBe(true)
    })

    it('applies defaults when an old row has a partial filter object', () => {
        expect(normalizeLogDrainFilter({ environment: 'qa' })).toEqual({
            projectId: null,
            serviceId: null,
            environment: 'qa',
            minLevel: 'info',
            textPattern: null,
        })
    })

    it('handles nullable runtime log metadata safely', () => {
        const runtime = record({
            deploymentId: null,
            environment: null,
            serviceId: null,
            projectId: null,
            serviceName: null,
            phase: null,
            step: null,
            stage: null,
        })
        expect(
            matchesLogDrainFilters(runtime, normalizeLogDrainFilter(null))
        ).toBe(true)
        expect(
            matchesLogDrainFilters(
                runtime,
                normalizeLogDrainFilter({ environment: 'production' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                runtime,
                normalizeLogDrainFilter({ projectId: 'project-1' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                runtime,
                normalizeLogDrainFilter({ serviceId: 'service-1' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                runtime,
                normalizeLogDrainFilter({ textPattern: 'deployment' })
            )
        ).toBe(true)
        expect(
            matchesLogDrainFilters(
                record({ environment: 'Prod' }),
                normalizeLogDrainFilter({ environment: 'prod' })
            )
        ).toBe(true)
    })
})

describe('redaction', () => {
    it('removes bearer tokens and key=value secrets', () => {
        expect(
            redactLogLine(
                'Authorization: Bearer abcdefghijklmnop password=hunter2 token=ghp_abcdefghijklmnopqrstuvwxyz'
            )
        ).not.toContain('abcdefghijklmnop')
        expect(
            redactLogLine('password=hunter2 token=abc123secret')
        ).not.toContain('hunter2')
        expect(redactLogLine('token=abc123secret')).not.toContain(
            'abc123secret'
        )
    })

    it('removes cloud keys, private keys and credentials in a URL', () => {
        const redacted = redactLogLine(
            'AKIAABCDEFGHIJKLMNOP -----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY----- https://user:pass@example.com/x'
        )
        expect(redacted).not.toContain('AKIAABCDEFGHIJKLMNOP')
        expect(redacted).not.toContain('secret')
        expect(redacted).not.toContain('user:pass')
    })

    it('removes a known drain secret even when no pattern matches it', () => {
        expect(redactLogLine('value=opaque-thing', ['opaque-thing'])).toBe(
            'value=***'
        )
    })

    it('removes the target URL, host, path, query, token and header values from delivery errors', () => {
        const target = {
            url: 'https://logs.example.com:8443/tenant/ingest?api_key=query-secret-123#frag',
            token: 'drain-token-456',
            headers: {
                'X-Scope-OrgID': 'header-value-789',
                'X-Short': 'x',
            },
        }
        const raw =
            'failed https://logs.example.com:8443/tenant/ingest?api_key=query-secret-123 ' +
            'host logs.example.com host:port logs.example.com:8443 path /tenant/ingest ' +
            'query api_key=query-secret-123 token drain-token-456 header header-value-789 short x'
        const redacted = redactLogDrainError(raw, target)
        for (const secret of [
            'logs.example.com',
            ':8443',
            '/tenant/ingest',
            'query-secret-123',
            'drain-token-456',
            'header-value-789',
        ]) {
            expect(redacted).not.toContain(secret)
        }
        expect(redacted).not.toContain(' x')
        const bounded = redactAndBoundLogDrainError(
            `${raw}${'y'.repeat(500)}`,
            target
        )
        expect(bounded.length).toBeLessThanOrEqual(301)
        expect(bounded).not.toContain('logs.example.com')
    })
})

describe('delivery cursor', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const createdAt = new Date('2026-12-08T12:00:00.000Z')

    it('round-trips the (createdAt, id) keyset position', () => {
        const encoded = encodeLogDrainDeliveryCursor({ createdAt, id })
        expect(decodeLogDrainDeliveryCursor(encoded)).toEqual({
            createdAt,
            id,
        })
    })

    it('rejects anything the client did not receive from us', () => {
        expect(decodeLogDrainDeliveryCursor('')).toBeNull()
        expect(decodeLogDrainDeliveryCursor('nope')).toBeNull()
        expect(
            decodeLogDrainDeliveryCursor('1700000000000.not-a-uuid')
        ).toBeNull()
        expect(
            decodeLogDrainDeliveryCursor(
                'NaN.11111111-1111-4111-8111-111111111111'
            )
        ).toBeNull()
    })
})
