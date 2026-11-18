import type { DockerImage } from '@deployer/contracts-entities'
import { describe, expect, it } from 'vitest'

import { summarizePrunePreview } from './models'

function image(sizeBytes: number | null): DockerImage {
    return {
        id: 'sha256:9f2c',
        registry: 'docker.io',
        repository: 'library/nginx',
        tag: null,
        digest: null,
        sizeBytes,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastSeenAt: '2026-01-01T00:00:00.000Z',
        labels: {},
    }
}

describe('summarizePrunePreview', () => {
    it("uses the server's total, not the page length, as the count", () => {
        const preview = summarizePrunePreview([image(100), image(100)], 250)
        expect(preview.count).toBe(250)
        expect(preview.loaded).toBe(2)
        expect(preview.bytes).toBe(200)
    })

    it('counts images without a reported size instead of adding zero', () => {
        const preview = summarizePrunePreview([image(4096), image(null)], 2)
        expect(preview.bytes).toBe(4096)
        expect(preview.unknownSizes).toBe(1)
    })

    it('reports an empty set without inventing bytes', () => {
        expect(summarizePrunePreview([], 0)).toEqual({
            count: 0,
            bytes: 0,
            loaded: 0,
            unknownSizes: 0,
        })
    })
})
