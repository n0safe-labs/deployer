import { describe, expect, it } from 'vitest'

import {
    bucketStatus,
    credentialStatus,
    isObjectStorageUnavailable,
    parsePolicyDocument,
    policyDocumentText,
    policyStatus,
    prefixLabel,
    storageBucketListQuery,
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
})
