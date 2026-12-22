import { describe, expect, it } from 'vitest'

import {
    LAST_GOOD_INGRESS_MAX_CONTENT_BYTES,
    lastGoodIngressContentSchema,
    lastGoodIngressContract,
    lastGoodIngressEntrySchema,
    lastGoodIngressReadOutputSchema,
    lastGoodIngressStatusSchema,
} from './last-good-ingress'

const HASH = 'a'.repeat(64)

const entry = {
    lane: 'default',
    schemaVersion: 1,
    content: { routes: [{ host: 'app.example.test', port: 8080 }] },
    contentHash: HASH,
    savedAt: 1_700_000_000_000,
    source: 'runtime-ingress',
    generation: 2,
}

describe('node-agent last-good ingress contract', () => {
    it('mounts local status and read procedures', () => {
        expect(Object.keys(lastGoodIngressContract).sort()).toEqual([
            'read',
            'status',
        ])
        const meta = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta?: {
                            '~openapi'?: { method?: string; path?: string }
                        }
                    }
                }
            )['~orpc']
        expect(meta(lastGoodIngressContract.status)).toBeDefined()
        expect(meta(lastGoodIngressContract.read)).toBeDefined()
    })

    it('accepts non-empty bounded ingress content and refuses secrets or empty values', () => {
        expect(lastGoodIngressEntrySchema.parse(entry)).toEqual(entry)
        expect(
            lastGoodIngressContentSchema.safeParse('upstream app=10.0.0.2:8080')
                .success
        ).toBe(true)
        expect(lastGoodIngressContentSchema.safeParse({}).success).toBe(false)
        expect(lastGoodIngressContentSchema.safeParse('   ').success).toBe(
            false
        )
        expect(
            lastGoodIngressContentSchema.safeParse({
                routes: [],
                privateKey: 'raw',
            }).success
        ).toBe(false)
        expect(
            lastGoodIngressContentSchema.safeParse({
                headers: { authorization: 'Bearer raw' },
            }).success
        ).toBe(false)
        expect(
            lastGoodIngressContentSchema.safeParse(
                'a'.repeat(LAST_GOOD_INGRESS_MAX_CONTENT_BYTES + 1)
            ).success
        ).toBe(false)
    })

    it('never carries metadata for absent or corrupt status and rejects mismatched reads', () => {
        expect(
            lastGoodIngressStatusSchema.safeParse({
                lane: 'default',
                presence: 'absent',
                schemaVersion: null,
                contentHash: null,
                savedAt: null,
                source: null,
                generation: null,
                reason: 'No last-good ingress cached for lane default.',
            }).success
        ).toBe(true)
        expect(
            lastGoodIngressStatusSchema.safeParse({
                lane: 'default',
                presence: 'corrupt',
                schemaVersion: null,
                contentHash: HASH,
                savedAt: null,
                source: null,
                generation: null,
                reason: 'Stored file is corrupt.',
            }).success
        ).toBe(false)
        expect(
            lastGoodIngressStatusSchema.safeParse({
                lane: 'default',
                presence: 'present',
                schemaVersion: null,
                contentHash: HASH,
                savedAt: entry.savedAt,
                source: entry.source,
                generation: 1,
                reason: null,
            }).success
        ).toBe(false)
        const status = {
            lane: 'default',
            presence: 'present' as const,
            schemaVersion: 1,
            contentHash: HASH,
            savedAt: entry.savedAt,
            source: entry.source,
            generation: 2,
            reason: null,
        }
        expect(
            lastGoodIngressReadOutputSchema.safeParse({ status, entry }).success
        ).toBe(true)
        expect(
            lastGoodIngressReadOutputSchema.safeParse({
                status,
                entry: { ...entry, contentHash: 'b'.repeat(64) },
            }).success
        ).toBe(false)
    })

    it('exposes no credential-shaped output fields', () => {
        const keys = Object.keys(lastGoodIngressEntrySchema.shape)
        for (const key of keys) {
            expect(key).not.toMatch(
                /password|secret|token|credential|private[-_]?key/i
            )
        }
    })
})
