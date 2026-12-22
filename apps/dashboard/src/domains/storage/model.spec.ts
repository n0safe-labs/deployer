import { describe, expect, it } from 'vitest'

import {
    OBJECT_UPLOAD_MAX_BYTES,
    activeMeasureLease,
    bucketStatus,
    credentialStatus,
    downloadDisplayBytes,
    isObjectStorageUnavailable,
    latestMeasureRun,
    measureRunStatus,
    measureRunSummary,
    normalizeObjectPrefix,
    objectDeleteGuard,
    objectDisplayBytes,
    objectMetadataRows,
    objectPrefixCrumbs,
    objectPresignSummary,
    parsePolicyDocument,
    policyDocumentText,
    policyStatus,
    prefixLabel,
    storageBucketListQuery,
    uploadBodyGuard,
    validateObjectBrowserKey,
    visibilityLabel,
} from './model'

describe('storage model', () => {
    it('maps every bucket lifecycle state to a word and a tone', () => {
        expect(bucketStatus('ready')).toEqual({ tone: 'live', word: 'Ready' })
        expect(bucketStatus('provisioning').tone).toBe('motion')
        expect(bucketStatus('degraded').tone).toBe('fault')
        expect(bucketStatus('failed').tone).toBe('fault')
        expect(bucketStatus('deleting').tone).toBe('motion')
    })

    it('maps policy and credential states', () => {
        expect(policyStatus('applied')).toEqual({
            tone: 'live',
            word: 'Applied',
        })
        expect(policyStatus('failed').tone).toBe('fault')
        expect(policyStatus('removed').tone).toBe('idle')
        expect(credentialStatus('active').tone).toBe('live')
        expect(credentialStatus('revoked').tone).toBe('idle')
    })

    it('labels visibility and a prefix honestly', () => {
        expect(visibilityLabel('public-read')).toBe('Public read')
        expect(visibilityLabel('private')).toBe('Private')
        expect(prefixLabel(null)).toBe('Whole bucket')
        expect(prefixLabel('app')).toBe('app')
    })

    it('parses an empty document as null', () => {
        expect(parsePolicyDocument('   ')).toEqual({ ok: true, value: null })
    })

    it('parses a JSON object and keeps it verbatim', () => {
        const document = { Version: '2012-10-17', Statement: [] }
        expect(parsePolicyDocument(JSON.stringify(document))).toEqual({
            ok: true,
            value: document,
        })
    })

    it('refuses invalid JSON and non-object documents', () => {
        expect(parsePolicyDocument('{').ok).toBe(false)
        expect(parsePolicyDocument('[]').ok).toBe(false)
        expect(parsePolicyDocument('"private"').ok).toBe(false)
    })

    it('formats a stored document for the editor', () => {
        expect(policyDocumentText(null)).toBe('')
        expect(policyDocumentText({ Version: '2012-10-17' })).toContain(
            '"Version": "2012-10-17"'
        )
    })

    it('recognises the runtime dependency_missing refusal', () => {
        expect(isObjectStorageUnavailable({ status: 424 })).toBe(true)
        expect(isObjectStorageUnavailable({ code: 'FAILED_DEPENDENCY' })).toBe(
            true
        )
        expect(isObjectStorageUnavailable({ data: { status: 424 } })).toBe(true)
        expect(isObjectStorageUnavailable({ status: 403 })).toBe(false)
        expect(isObjectStorageUnavailable(null)).toBe(false)
    })

    it('omits empty list filters instead of sending empty strings', () => {
        expect(
            storageBucketListQuery({
                q: '',
                status: 'all',
                projectId: '',
                offset: 0,
                limit: 20,
            })
        ).toEqual({ limit: 20, offset: 0 })
        expect(
            storageBucketListQuery({
                q: 'assets',
                status: 'ready',
                projectId: 'project-1',
                offset: 20,
                limit: 10,
            })
        ).toEqual({
            name: 'assets',
            status: 'ready',
            projectId: 'project-1',
            offset: 20,
            limit: 10,
        })
    })

    it('validates object keys and normalizes listing prefixes', () => {
        expect(validateObjectBrowserKey(' reports/a.csv ')).toEqual({
            ok: true,
            value: 'reports/a.csv',
        })
        expect(validateObjectBrowserKey('/abs')).toMatchObject({ ok: false })
        expect(validateObjectBrowserKey('a/../b')).toMatchObject({ ok: false })
        expect(validateObjectBrowserKey('')).toMatchObject({ ok: false })
        expect(normalizeObjectPrefix('')).toEqual({ ok: true, value: '' })
        expect(normalizeObjectPrefix('reports//2026/')).toEqual({
            ok: true,
            value: 'reports/2026/',
        })
        expect(normalizeObjectPrefix('/reports')).toMatchObject({ ok: false })
        expect(normalizeObjectPrefix('a/../b')).toMatchObject({ ok: false })
    })

    it('builds prefix crumbs and display metadata honestly', () => {
        expect(objectPrefixCrumbs('')).toEqual([])
        expect(objectPrefixCrumbs('reports/2026/')).toEqual([
            { label: 'reports', prefix: 'reports/' },
            { label: '2026', prefix: 'reports/2026/' },
        ])
        expect(objectDisplayBytes(null)).toBe('Not reported')
        expect(objectDisplayBytes(512)).toBe('512 B')
        expect(objectDisplayBytes(2048)).toBe('2.0 KiB')
        expect(
            objectMetadataRows({
                bucketId: 'bucket-1',
                key: 'a.txt',
                sizeBytes: 12,
                etag: 'e1',
                sha256: null,
                contentType: 'text/plain',
            })
        ).toEqual(
            expect.arrayContaining([
                { label: 'Key', value: 'a.txt', mono: true },
                { label: 'Size', value: '12 B', mono: false },
                { label: 'ETag', value: 'e1', mono: true },
                { label: 'SHA-256', value: 'Not reported', mono: true },
                { label: 'Content type', value: 'text/plain', mono: false },
            ])
        )
    })

    it('handles presign summaries, inline upload guards and download bytes', () => {
        expect(
            objectPresignSummary({
                url: 'https://s3.test/x?sig=1',
                method: 'PUT',
                expiresAt: '2026-01-02T03:19:05.000Z',
                headers: { 'content-type': 'text/plain' },
            })
        ).toEqual({
            method: 'PUT',
            url: 'https://s3.test/x?sig=1',
            expiresAt: '2026-01-02T03:19:05.000Z',
            headers: [{ name: 'content-type', value: 'text/plain' }],
        })
        expect(uploadBodyGuard('aGVsbG8=', 5)).toEqual({
            ok: true,
            bodyBase64: 'aGVsbG8=',
            sizeBytes: 5,
        })
        expect(uploadBodyGuard('aGVsbG8=', 4)).toMatchObject({ ok: false })
        expect(uploadBodyGuard('not base64', 100)).toMatchObject({ ok: false })
        expect(uploadBodyGuard('', 0)).toMatchObject({ ok: true, sizeBytes: 0 })
        expect(OBJECT_UPLOAD_MAX_BYTES).toBeGreaterThan(0)
        expect(
            downloadDisplayBytes({ sizeBytes: 5, bodyBase64: 'aGVsbG8=' })
        ).toBe(5)
    })

    it('decides the guarded delete only after explicit confirmation', () => {
        expect(objectDeleteGuard({ key: 'a.txt', confirmed: false })).toEqual({
            ok: false,
            reason: 'Confirm the delete: it cannot be undone.',
        })
        expect(objectDeleteGuard({ key: 'a.txt', confirmed: true })).toEqual({
            ok: true,
            key: 'a.txt',
            expectedEtag: null,
        })
        expect(
            objectDeleteGuard({
                key: 'a.txt',
                confirmed: true,
                expectedEtag: '"e1"',
            })
        ).toEqual({ ok: true, key: 'a.txt', expectedEtag: 'e1' })
        expect(
            objectDeleteGuard({
                key: 'a.txt',
                confirmed: true,
                expectedEtag: 'bad\n',
            })
        ).toMatchObject({ ok: false })
    })

    it('maps measure-run status and latest honest summary', () => {
        expect(measureRunStatus('running')).toEqual({
            tone: 'motion',
            word: 'Running',
        })
        expect(measureRunStatus('succeeded')).toEqual({
            tone: 'live',
            word: 'Succeeded',
        })
        expect(measureRunStatus('partial').tone).toBe('fault')
        expect(measureRunStatus('failed').tone).toBe('fault')
        const older = {
            id: 'run-1',
            trigger: 'manual' as const,
            status: 'succeeded' as const,
            measured: 1,
            failed: [],
            truncated: false,
            error: null,
            actorId: null,
            startedAt: '2026-01-01T00:00:00.000Z',
            finishedAt: '2026-01-01T00:01:00.000Z',
        }
        const newer = {
            ...older,
            id: 'run-2',
            status: 'partial' as const,
            measured: 2,
            truncated: true,
            failed: [
                {
                    bucketId: '11111111-1111-4111-8111-111111111111',
                    reason: 'S3 SlowDown',
                },
            ],
            error: '1 of 3 bucket(s) failed',
            startedAt: '2026-01-02T00:00:00.000Z',
        }
        expect(latestMeasureRun([])).toBeNull()
        expect(latestMeasureRun([older, newer])?.id).toBe('run-2')
        expect(measureRunSummary(newer)).toBe(
            '2 measured, 1 failed, truncated sweep'
        )
        expect(
            activeMeasureLease({
                data: [older],
                lease: {
                    owner: 'sweep-1',
                    expiresAt: '2026-01-02T00:05:00.000Z',
                },
            })
        ).toEqual({
            owner: 'sweep-1',
            expiresAt: '2026-01-02T00:05:00.000Z',
        })
        expect(activeMeasureLease(undefined)).toBeNull()
    })
})
