import { describe, expect, it } from 'vitest'

import {
    imageUpdateLines,
    imageUpdateSourceWord,
    imageUpdateVerdictTone,
    imageUpdateVerdictWord,
    unusedImagePreview,
} from './image-update-model'

describe('image update verdict wording (E10)', () => {
    it('names each verdict exactly as the runtime proved it', () => {
        expect(imageUpdateVerdictWord('update_available')).toBe(
            'Update available'
        )
        expect(imageUpdateVerdictWord('current')).toBe('Same digest')
        expect(imageUpdateVerdictWord('unknown')).toBe('Unknown')
    })

    it('names where the answer came from', () => {
        expect(imageUpdateSourceWord('registry')).toBe('registry manifest')
        expect(imageUpdateSourceWord('pinned_reference')).toBe('pinned digest')
        expect(imageUpdateSourceWord('none')).toBe('none')
    })

    it('tones an update as attention, same digest as live, unknown as idle', () => {
        expect(imageUpdateVerdictTone('update_available')).toBe('motion')
        expect(imageUpdateVerdictTone('current')).toBe('live')
        expect(imageUpdateVerdictTone('unknown')).toBe('idle')
    })

    it('carries the unknown reason through unchanged', () => {
        const lines = imageUpdateLines({
            serviceId: '11111111-1111-4111-8111-111111111111',
            image: 'ghcr.io/acme/app:latest',
            runningDigest: 'sha256:aaa',
            registryDigest: null,
            verdict: 'unknown',
            source: 'none',
            reason: 'the registry answered 401',
            checkedAt: '2026-01-05T12:00:00.000Z',
        })
        expect(lines).toEqual({
            verdictWord: 'Unknown',
            sourceWord: 'none',
            reason: 'the registry answered 401',
        })
    })
})

describe('unused image preview (E10)', () => {
    it('counts only untagged images and sums the sizes the engine listed', () => {
        expect(
            unusedImagePreview([
                { tag: null, sizeBytes: 100 },
                { tag: '', sizeBytes: 50 },
                { tag: 'latest', sizeBytes: 999 },
            ])
        ).toEqual({ kind: 'ready', count: 2, totalBytes: 150 })
    })

    it('refuses the preview when the engine reported no size', () => {
        const preview = unusedImagePreview([
            { tag: null, sizeBytes: 100 },
            { tag: null, sizeBytes: null },
        ])
        expect(preview.kind).toBe('refused')
        if (preview.kind === 'refused') {
            expect(preview.count).toBe(2)
            expect(preview.reason).toContain('did not report a size')
        }
    })

    it('is ready with zero candidates and no invented bytes', () => {
        expect(unusedImagePreview([{ tag: 'v1', sizeBytes: 10 }])).toEqual({
            kind: 'ready',
            count: 0,
            totalBytes: 0,
        })
    })
})
