import { describe, expect, it } from 'vitest'

import {
    normalizeImageReference,
    planRegistryBlobGc,
    type RegistryManifestDescriptor,
} from './registry-gc.policy'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-09T12:00:00.000Z')

function manifest(input: {
    digest: string
    tags: string[]
    createdAt: string | null
    blobs?: { digest: string; sizeBytes: number }[]
}): RegistryManifestDescriptor {
    return {
        repository: 'deployer/svc',
        digest: input.digest,
        tags: input.tags,
        createdAt: input.createdAt,
        sizeBytes: 0,
        blobs: input.blobs ?? [
            { digest: 'sha256:config', sizeBytes: 10 },
            { digest: 'sha256:layer', sizeBytes: 100 },
        ],
    }
}

const old = '2026-11-01T00:00:00.000Z'
const fresh = '2026-12-09T00:00:00.000Z'

describe('registry blob GC policy', () => {
    it('normalises references without scheme or case', () => {
        expect(
            normalizeImageReference(' HTTP://127.0.0.1:5000/Deployer/Svc:Tag/ ')
        ).toBe('127.0.0.1:5000/deployer/svc:tag')
    })

    it('keeps an old image a deployment still references', () => {
        const plan = planRegistryBlobGc({
            manifests: [
                manifest({
                    digest: 'sha256:a',
                    tags: ['live'],
                    createdAt: old,
                }),
            ],
            references: {
                imageReferences: new Set(['127.0.0.1:5000/deployer/svc:live']),
                manifestDigests: new Set(),
            },
            options: { now: NOW, retentionGraceMs: 7 * DAY },
        })

        expect(plan.deleteManifests).toEqual([])
        expect(plan.deleteBlobs).toEqual([])
        expect(plan.protectedManifests).toBe(1)
        expect(plan.keptManifests).toBe(1)
    })

    it('keeps an unreferenced image inside the retention grace', () => {
        const plan = planRegistryBlobGc({
            manifests: [
                manifest({
                    digest: 'sha256:new',
                    tags: ['new'],
                    createdAt: fresh,
                }),
            ],
            references: {
                imageReferences: new Set(),
                manifestDigests: new Set(),
            },
            options: { now: NOW, retentionGraceMs: 7 * DAY },
        })

        expect(plan.deleteManifests).toEqual([])
        expect(plan.graceManifests).toBe(1)
    })

    it('keeps the age unknown image rather than guessing it is old', () => {
        const plan = planRegistryBlobGc({
            manifests: [
                manifest({ digest: 'sha256:x', tags: ['x'], createdAt: null }),
            ],
            references: {
                imageReferences: new Set(),
                manifestDigests: new Set(),
            },
            options: { now: NOW, retentionGraceMs: 7 * DAY },
        })

        expect(plan.deleteManifests).toEqual([])
        expect(plan.graceManifests).toBe(1)
    })

    it('deletes an unreferenced old manifest and its blobs', () => {
        const plan = planRegistryBlobGc({
            manifests: [
                manifest({ digest: 'sha256:a', tags: ['old'], createdAt: old }),
            ],
            references: {
                imageReferences: new Set(),
                manifestDigests: new Set(),
            },
            options: { now: NOW, retentionGraceMs: 7 * DAY },
        })

        expect(plan.deleteTags).toEqual(['deployer/svc:old'])
        expect(plan.deleteManifests).toEqual(['deployer/svc@sha256:a'])
        expect(plan.deleteBlobs).toEqual([
            'deployer/svc@sha256:config',
            'deployer/svc@sha256:layer',
        ])
        expect(plan.reclaimedBytes).toBe(110)
    })

    it('reference-counts a shared layer across kept manifests', () => {
        const plan = planRegistryBlobGc({
            manifests: [
                manifest({
                    digest: 'sha256:keep',
                    tags: ['keep'],
                    createdAt: old,
                    blobs: [
                        { digest: 'sha256:shared', sizeBytes: 100 },
                        { digest: 'sha256:only-kept', sizeBytes: 5 },
                    ],
                }),
                manifest({
                    digest: 'sha256:drop',
                    tags: ['drop'],
                    createdAt: old,
                    blobs: [
                        { digest: 'sha256:shared', sizeBytes: 100 },
                        { digest: 'sha256:only-dropped', sizeBytes: 7 },
                    ],
                }),
            ],
            references: {
                imageReferences: new Set(['deployer/svc:keep']),
                manifestDigests: new Set(),
            },
            options: { now: NOW, retentionGraceMs: 7 * DAY },
        })

        expect(plan.deleteBlobs).toEqual(['deployer/svc@sha256:only-dropped'])
        expect(plan.reclaimedBytes).toBe(7)
    })

    it('protects a manifest named only by a digest (promotion/rollback)', () => {
        const plan = planRegistryBlobGc({
            manifests: [
                manifest({
                    digest: 'sha256:promoted',
                    tags: [],
                    createdAt: old,
                }),
            ],
            references: {
                imageReferences: new Set(),
                manifestDigests: new Set(['sha256:promoted']),
            },
            options: { now: NOW, retentionGraceMs: 7 * DAY },
        })

        expect(plan.deleteManifests).toEqual([])
        expect(plan.protectedManifests).toBe(1)
    })
})
