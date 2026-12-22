import { describe, expect, it } from 'vitest'

import {
    buildCopyPayload,
    buildCreatePolicyPayload,
    buildDeleteManifestPayload,
    buildDeleteTagPayload,
    buildRetagPayload,
    buildUpdatePolicyPayload,
    newIdempotencyKey,
    parseBoolean,
    parseProtectedTags,
    validateProtectedTags,
} from './mutations-form'

const DIGEST = `sha256:${'a'.repeat(64)}`

describe('idempotency keys', () => {
    it('returns a fresh non-empty key bounded to the contract maximum', () => {
        const keys = Array.from({ length: 100 }, () => newIdempotencyKey())
        for (const key of keys) {
            expect(key.trim()).not.toBe('')
            expect(key.length).toBeLessThanOrEqual(200)
        }
        expect(new Set(keys).size).toBe(keys.length)
    })
})

describe('protected tag parsing and validation', () => {
    it('splits on commas and newlines, trims, drops empties and dedupes', () => {
        expect(
            parseProtectedTags(' prod-*, latest,\nprod-* ,, \n  release-*  \n')
        ).toEqual(['prod-*', 'latest', 'release-*'])
        expect(parseProtectedTags(' , \n ')).toEqual([])
    })

    it('enforces the 1..200 count bound and 256-character tag bound', () => {
        expect(validateProtectedTags([])).toBe('policy-protected-tags-required')
        const tooMany = Array.from(
            { length: 201 },
            (_, index) => `tag-${String(index)}`
        )
        expect(validateProtectedTags(tooMany)).toBe(
            'policy-protected-tags-too-many'
        )
        expect(validateProtectedTags(['a'.repeat(257)])).toBe(
            'policy-protected-tag-too-long'
        )
        expect(
            validateProtectedTags(
                Array.from(
                    { length: 200 },
                    (_, index) => `tag-${String(index)}`
                )
            )
        ).toBeNull()
        expect(validateProtectedTags(['a'.repeat(256)])).toBeNull()
    })

    it('parses boolean form values with sensible defaults', () => {
        expect(parseBoolean(true)).toBe(true)
        expect(parseBoolean('false')).toBe(false)
        expect(parseBoolean('ON')).toBe(true)
        expect(parseBoolean('', true)).toBe(true)
        expect(parseBoolean(undefined, true)).toBe(true)
    })
})

describe('delete payload builders', () => {
    it('trims required fields, omits an empty expected digest, and defaults acks to false', () => {
        const result = buildDeleteTagPayload({
            registryId: ' r1 ',
            repository: ' acme/api ',
            tag: ' prod-1 ',
            expectedDigest: '   ',
            idempotencyKey: ' key-1 ',
        })
        expect(result).toEqual({
            ok: true,
            value: {
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'prod-1',
                acknowledgeSharedTags: false,
                acknowledgeReferrers: false,
                idempotencyKey: 'key-1',
            },
        })
    })

    it('keeps the optional digest and only sends true acknowledgements when checked', () => {
        const result = buildDeleteTagPayload({
            registryId: 'r1',
            repository: 'acme/api',
            tag: 'prod-1',
            expectedDigest: ` ${DIGEST} `,
            acknowledgeSharedTags: true,
            acknowledgeReferrers: true,
            idempotencyKey: 'key-2',
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.value.expectedDigest).toBe(DIGEST)
        expect(result.value.acknowledgeSharedTags).toBe(true)
        expect(result.value.acknowledgeReferrers).toBe(true)
    })

    it('requires non-empty fields and rejects a malformed optional digest locally', () => {
        expect(
            buildDeleteTagPayload({
                registryId: '',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'registry-required' })
        expect(
            buildDeleteTagPayload({
                registryId: 'r1',
                repository: ' ',
                tag: 'v1',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'repository-required' })
        expect(
            buildDeleteTagPayload({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'bad tag',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'tag-invalid' })
        expect(
            buildDeleteTagPayload({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                expectedDigest: 'not-a-digest',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'digest-invalid' })
        expect(
            buildDeleteTagPayload({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: '',
            })
        ).toEqual({ ok: false, error: 'idempotency-key-invalid' })
    })

    it('builds manifest delete payloads with digest and false acknowledgement defaults', () => {
        const result = buildDeleteManifestPayload({
            registryId: 'r1',
            repository: ' acme/api ',
            digest: ` ${DIGEST} `,
            idempotencyKey: 'key-3',
        })
        expect(result).toEqual({
            ok: true,
            value: {
                registryId: 'r1',
                repository: 'acme/api',
                digest: DIGEST,
                acknowledgeSharedTags: false,
                acknowledgeReferrers: false,
                idempotencyKey: 'key-3',
            },
        })
        expect(
            buildDeleteManifestPayload({
                registryId: 'r1',
                repository: 'acme/api',
                digest: '',
                idempotencyKey: 'key-3',
            })
        ).toEqual({ ok: false, error: 'digest-required' })
    })
})

describe('retag and copy payload builders', () => {
    it('trims and forwards retag fields', () => {
        const result = buildRetagPayload({
            registryId: ' r1 ',
            repository: ' acme/api ',
            sourceReference: ' v1 ',
            targetTag: ' v2 ',
            idempotencyKey: ' key-4 ',
        })
        expect(result).toEqual({
            ok: true,
            value: {
                registryId: 'r1',
                repository: 'acme/api',
                sourceReference: 'v1',
                targetTag: 'v2',
                idempotencyKey: 'key-4',
            },
        })
    })

    it('requires source reference and target tag on retag', () => {
        expect(
            buildRetagPayload({
                registryId: 'r1',
                repository: 'acme/api',
                sourceReference: '',
                targetTag: 'v2',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'reference-required' })
        expect(
            buildRetagPayload({
                registryId: 'r1',
                repository: 'acme/api',
                sourceReference: 'v1',
                targetTag: '',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'tag-required' })
    })

    it('trims and forwards every copy field', () => {
        const result = buildCopyPayload({
            sourceRegistryId: ' r1 ',
            sourceRepository: ' acme/api ',
            sourceReference: ' v1 ',
            targetRegistryId: ' r2 ',
            targetRepository: ' mirror/api ',
            targetTag: ' release-1 ',
            idempotencyKey: ' key-5 ',
        })
        expect(result).toEqual({
            ok: true,
            value: {
                sourceRegistryId: 'r1',
                sourceRepository: 'acme/api',
                sourceReference: 'v1',
                targetRegistryId: 'r2',
                targetRepository: 'mirror/api',
                targetTag: 'release-1',
                idempotencyKey: 'key-5',
            },
        })
        expect(
            buildCopyPayload({
                sourceRegistryId: 'r1',
                sourceRepository: 'acme/api',
                sourceReference: 'v1',
                targetRegistryId: '',
                targetRepository: 'mirror/api',
                targetTag: 'release-1',
                idempotencyKey: 'k',
            })
        ).toEqual({ ok: false, error: 'registry-required' })
    })
})

describe('policy payload builders', () => {
    it('trims the pattern, parses tags, and defaults switches to true', () => {
        const result = buildCreatePolicyPayload({
            registryId: ' r1 ',
            repositoryPattern: ' acme/* ',
            protectedTagsText: 'prod-*, latest, prod-*',
        })
        expect(result).toEqual({
            ok: true,
            value: {
                registryId: 'r1',
                repositoryPattern: 'acme/*',
                protectedTags: ['prod-*', 'latest'],
                preventDelete: true,
                preventOverwrite: true,
                enabled: true,
            },
        })
    })

    it('respects false booleans and validates policy field bounds', () => {
        const result = buildCreatePolicyPayload({
            registryId: 'r1',
            repositoryPattern: 'acme/*',
            protectedTagsText: 'latest',
            preventDelete: false,
            preventOverwrite: 'false',
            enabled: 'off',
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.value.preventDelete).toBe(false)
        expect(result.value.preventOverwrite).toBe(false)
        expect(result.value.enabled).toBe(false)

        expect(
            buildCreatePolicyPayload({
                registryId: 'r1',
                repositoryPattern: ' ',
                protectedTagsText: 'latest',
            })
        ).toEqual({ ok: false, error: 'policy-repository-required' })
        expect(
            buildCreatePolicyPayload({
                registryId: 'r1',
                repositoryPattern: 'a'.repeat(1001),
                protectedTagsText: 'latest',
            })
        ).toEqual({ ok: false, error: 'policy-repository-too-long' })
        expect(
            buildCreatePolicyPayload({
                registryId: 'r1',
                repositoryPattern: 'acme/*',
                protectedTagsText: ' , \n ',
            })
        ).toEqual({ ok: false, error: 'policy-protected-tags-required' })
    })

    it('builds the update call input with params id and trimmed body', () => {
        const result = buildUpdatePolicyPayload({
            policyId: ' p1 ',
            repositoryPattern: ' acme/api ',
            protectedTagsText: 'prod-*\nlatest',
            preventDelete: true,
            preventOverwrite: false,
            enabled: true,
        })
        expect(result).toEqual({
            ok: true,
            value: {
                params: { id: 'p1' },
                body: {
                    repositoryPattern: 'acme/api',
                    protectedTags: ['prod-*', 'latest'],
                    preventDelete: true,
                    preventOverwrite: false,
                    enabled: true,
                },
            },
        })
        expect(
            buildUpdatePolicyPayload({
                policyId: '',
                repositoryPattern: 'acme/api',
                protectedTagsText: 'latest',
            })
        ).toEqual({ ok: false, error: 'policy-id-required' })
    })
})
