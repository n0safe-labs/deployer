import { describe, expect, it } from 'vitest'

import {
    buildLifecycleConfiguration,
    decodeCredentialMaterial,
    deriveBucketStatusFromProbe,
    encodeCredentialMaterial,
    normalizeBucketPrefix,
    relativeBucketKey,
    safeBucketErrorText,
    validateBucketKey,
    validateBucketName,
    validateContinuationToken,
    validateCorsRules,
    validateExpectedEtag,
    validateLifecycleRules,
    validateListDelimiter,
    validateObjectContentType,
    validateObjectListPrefix,
    validatePresignInput,
    validateRetentionDays,
    validateUploadBase64,
} from './bucket.rules'

describe('bucket name rules', () => {
    it('accepts a DNS-ish name and refuses underscores, uppercase and IP shapes', () => {
        expect(validateBucketName('tenant-bucket')).toEqual({
            ok: true,
            value: 'tenant-bucket',
        })
        expect(validateBucketName('a.b-c')).toEqual({
            ok: true,
            value: 'a.b-c',
        })
        expect(validateBucketName('tenant_bucket')).toMatchObject({ ok: false })
        expect(validateBucketName('Tenant-bucket')).toMatchObject({ ok: false })
        expect(validateBucketName('10.0.0.1')).toMatchObject({ ok: false })
        expect(validateBucketName('ab')).toMatchObject({ ok: false })
        expect(validateBucketName(`a${'b'.repeat(63)}`)).toMatchObject({
            ok: false,
        })
        expect(validateBucketName('-leading')).toMatchObject({ ok: false })
    })
})

describe('prefix rules', () => {
    it('normalizes slashes and empty segments, refusing dot segments', () => {
        expect(normalizeBucketPrefix('/app//reports/')).toEqual({
            ok: true,
            value: 'app/reports',
        })
        expect(normalizeBucketPrefix('')).toEqual({ ok: true, value: null })
        expect(normalizeBucketPrefix(undefined)).toEqual({
            ok: true,
            value: null,
        })
        expect(normalizeBucketPrefix('app/../etc')).toMatchObject({ ok: false })
    })
})

describe('retention rules', () => {
    it('bounds retention to whole days', () => {
        expect(validateRetentionDays(30)).toEqual({ ok: true, value: 30 })
        expect(validateRetentionDays(null)).toEqual({ ok: true, value: null })
        expect(validateRetentionDays(0)).toMatchObject({ ok: false })
        expect(validateRetentionDays(3651)).toMatchObject({ ok: false })
        expect(validateRetentionDays(1.5)).toMatchObject({ ok: false })
    })
})

describe('CORS rules', () => {
    it('normalizes origins and methods', () => {
        expect(
            validateCorsRules([
                {
                    allowedOrigins: ['https://console.example.com/'],
                    allowedMethods: ['GET', 'PUT', 'GET'],
                    allowedHeaders: ['content-type'],
                    maxAgeSeconds: 300,
                },
            ])
        ).toEqual({
            ok: true,
            value: [
                {
                    allowedOrigins: ['https://console.example.com'],
                    allowedMethods: ['GET', 'PUT'],
                    allowedHeaders: ['content-type'],
                    maxAgeSeconds: 300,
                },
            ],
        })
    })

    it('refuses a path, credentials, an unknown method and an oversized list', () => {
        expect(
            validateCorsRules([
                {
                    allowedOrigins: ['https://example.com/path'],
                    allowedMethods: ['GET'],
                },
            ])
        ).toMatchObject({ ok: false })
        expect(
            validateCorsRules([
                {
                    allowedOrigins: ['https://user:pass@example.com'],
                    allowedMethods: ['GET'],
                },
            ])
        ).toMatchObject({ ok: false })
        expect(
            validateCorsRules([
                {
                    allowedOrigins: ['*'],
                    allowedMethods: ['PATCH'],
                },
            ])
        ).toMatchObject({ ok: false })
        expect(
            validateCorsRules(
                Array.from({ length: 21 }, () => ({
                    allowedOrigins: ['*'],
                    allowedMethods: ['GET'],
                }))
            )
        ).toMatchObject({ ok: false })
    })
})

describe('lifecycle rules', () => {
    it('validates expiration and normalizes the prefix', () => {
        expect(
            validateLifecycleRules([
                { id: 'logs', prefix: '/logs/', expirationDays: 30 },
            ])
        ).toEqual({
            ok: true,
            value: [{ id: 'logs', prefix: 'logs', expirationDays: 30 }],
        })
        expect(validateLifecycleRules([{ expirationDays: 0 }])).toMatchObject({
            ok: false,
        })
    })

    it('expresses retention as one rule and lets it win over a stale one', () => {
        const configuration = buildLifecycleConfiguration({
            rules: [
                { id: 'retention', expirationDays: 365 },
                { id: 'logs', expirationDays: 7 },
            ],
            retentionDays: 30,
            prefix: 'app',
        })
        expect(configuration).toEqual({
            ok: true,
            value: [
                { id: 'logs', expirationDays: 7 },
                {
                    id: 'retention',
                    prefix: 'app',
                    enabled: true,
                    expirationDays: 30,
                },
            ],
        })
    })
})

describe('object key and presign rules', () => {
    it('refuses a leading slash, dot segments and control characters', () => {
        expect(validateBucketKey('reports/a.csv')).toEqual({
            ok: true,
            value: 'reports/a.csv',
        })
        expect(validateBucketKey('/a.txt')).toMatchObject({ ok: false })
        expect(validateBucketKey('a/../b')).toMatchObject({ ok: false })
        expect(validateBucketKey('a\u0000b')).toMatchObject({ ok: false })
        expect(validateBucketKey('')).toMatchObject({ ok: false })
    })

    it('bounds the presign expiry to 1..604800 seconds', () => {
        expect(validatePresignInput({ key: 'a', expiresSeconds: 60 })).toEqual({
            ok: true,
            value: { key: 'a', expiresSeconds: 60 },
        })
        expect(
            validatePresignInput({ key: 'a', expiresSeconds: 0 })
        ).toMatchObject({ ok: false })
        expect(
            validatePresignInput({ key: 'a', expiresSeconds: 604_801 })
        ).toMatchObject({ ok: false })
    })

    it('normalizes list prefixes, delimiters and continuation tokens', () => {
        expect(validateObjectListPrefix('reports/2026/')).toEqual({
            ok: true,
            value: 'reports/2026/',
        })
        expect(validateObjectListPrefix('  //bad')).toMatchObject({ ok: false })
        expect(validateObjectListPrefix('a/../b')).toMatchObject({ ok: false })
        expect(validateObjectListPrefix('')).toEqual({ ok: true, value: null })
        expect(validateListDelimiter('/')).toEqual({ ok: true, value: '/' })
        expect(validateListDelimiter('a\nb')).toMatchObject({ ok: false })
        expect(validateContinuationToken(' token ')).toEqual({
            ok: true,
            value: 'token',
        })
        expect(validateContinuationToken('a\u0000b')).toMatchObject({
            ok: false,
        })
    })

    it('validates bounded base64 uploads, content types and expected ETags', () => {
        expect(validateUploadBase64('aGVsbG8=', 5)).toEqual({
            ok: true,
            value: { base64: 'aGVsbG8=', estimatedBytes: 5 },
        })
        expect(validateUploadBase64('aGVsbG8=', 4)).toMatchObject({
            ok: false,
        })
        expect(validateUploadBase64('not base64', 100)).toMatchObject({
            ok: false,
        })
        expect(validateObjectContentType(' text/plain ')).toEqual({
            ok: true,
            value: 'text/plain',
        })
        expect(validateObjectContentType('text/plain\n')).toMatchObject({
            ok: false,
        })
        expect(validateExpectedEtag('"abc"')).toEqual({
            ok: true,
            value: 'abc',
        })
        expect(relativeBucketKey('app/reports/a', 'app')).toBe('reports/a')
        expect(relativeBucketKey('other/a', 'app')).toBe('other/a')
    })
})

describe('health derivation', () => {
    it('makes an absent bucket failed and a backend error degraded', () => {
        expect(
            deriveBucketStatusFromProbe({
                exists: false,
                status: 404,
                reason: null,
            })
        ).toEqual({
            status: 'failed',
            reason: 'The bucket does not exist on the object-storage backend',
        })
        expect(
            deriveBucketStatusFromProbe({
                exists: false,
                status: 503,
                reason: 'S3 HEAD failed (HTTP 503 SlowDown)',
            })
        ).toEqual({
            status: 'degraded',
            reason: 'S3 HEAD failed (HTTP 503 SlowDown)',
        })
        expect(
            deriveBucketStatusFromProbe({
                exists: true,
                status: 200,
                reason: null,
            })
        ).toEqual({ status: 'ready', reason: null })
    })
})

describe('safe error text', () => {
    it('redacts a signature or credential query value and bounds the sentence', () => {
        const text = safeBucketErrorText(
            new Error(
                'failed on https://s3/x?X-Amz-Signature=abc123&X-Amz-Credential=AKID/scope Authorization: Bearer topsecret'
            )
        )
        expect(text).not.toContain('abc123')
        expect(text).not.toContain('topsecret')
        expect(text).toContain('[redacted]')
        expect(text.length).toBeLessThanOrEqual(300)
    })
})

describe('sealed credential material', () => {
    it('round-trips a secret with and without a session token', () => {
        const plain = encodeCredentialMaterial({
            secretAccessKey: 'secret',
            sessionToken: null,
        })
        expect(decodeCredentialMaterial(plain)).toEqual({
            secretAccessKey: 'secret',
            sessionToken: null,
        })

        const temporary = encodeCredentialMaterial({
            secretAccessKey: 'secret',
            sessionToken: 'token',
        })
        expect(decodeCredentialMaterial(temporary)).toEqual({
            secretAccessKey: 'secret',
            sessionToken: 'token',
        })
    })

    it('accepts a legacy plain value and refuses malformed JSON', () => {
        expect(decodeCredentialMaterial('legacy-secret')).toEqual({
            secretAccessKey: 'legacy-secret',
            sessionToken: null,
        })
        expect(decodeCredentialMaterial('{not-json')).toBeNull()
        expect(decodeCredentialMaterial('')).toBeNull()
    })
})
