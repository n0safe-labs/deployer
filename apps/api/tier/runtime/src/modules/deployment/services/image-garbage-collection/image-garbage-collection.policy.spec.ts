import { describe, expect, it } from 'vitest'

import {
    computeImageGcPlan,
    DEFAULT_IMAGES_TO_KEEP,
    imageRetentionLimit,
    manifestArtifactImage,
    type ImageGcCandidate,
} from './image-garbage-collection.policy'

const run = (
    id: string,
    status: ImageGcCandidate['status'],
    hour: number,
    containerImage: string | null = `registry/app:${id}`
): ImageGcCandidate => ({
    id,
    status,
    createdAt: new Date(Date.UTC(2026, 0, 1, hour)),
    containerImage,
})

const pruneImages = (plan: ReturnType<typeof computeImageGcPlan>) =>
    plan.prune.map((target) => target.image)

describe('imageRetentionLimit', () => {
    it('defaults to five images', () => {
        expect(DEFAULT_IMAGES_TO_KEEP).toBe(5)
        expect(imageRetentionLimit({})).toBe(5)
        expect(imageRetentionLimit(null)).toBe(5)
        expect(imageRetentionLimit(undefined)).toBe(5)
    })

    it('reads the per-service value and floors it', () => {
        expect(imageRetentionLimit({ maxImages: 2.9 })).toBe(2)
        expect(imageRetentionLimit({ maxImages: -3 })).toBe(0)
    })

    it('is 0 when autoCleanup is off, whatever maxImages says', () => {
        expect(imageRetentionLimit({ autoCleanup: false, maxImages: 9 })).toBe(
            0
        )
    })
})

describe('computeImageGcPlan', () => {
    it('keeps the newest N successful images and prunes the rest', () => {
        // newest-first, as the repository returns them
        const plan = computeImageGcPlan({
            candidates: [6, 5, 4, 3, 2, 1].map((hour) =>
                run(String(hour), 'success', hour)
            ),
            limit: 3,
        })

        expect(plan.keep).toEqual([
            'registry/app:6',
            'registry/app:5',
            'registry/app:4',
        ])
        expect(pruneImages(plan)).toEqual([
            'registry/app:3',
            'registry/app:2',
            'registry/app:1',
        ])
        // done-when: fifty deploys leave five images
        const fifty = computeImageGcPlan({
            candidates: Array.from({ length: 50 }, (_, index) =>
                run(String(index), 'success', index)
            ),
            limit: 5,
        })
        expect(fifty.keep).toHaveLength(5)
        expect(fifty.prune).toHaveLength(45)
    })

    it('never prunes an in-flight deployment image', () => {
        const plan = computeImageGcPlan({
            candidates: [
                run('6', 'success', 6),
                run('5', 'building', 5),
                run('4', 'success', 4),
                run('3', 'success', 3),
            ],
            limit: 1,
        })

        expect(plan.keep).toContain('registry/app:5')
        expect(pruneImages(plan)).toEqual(['registry/app:4', 'registry/app:3'])
    })

    it('never prunes the image of a rollback target', () => {
        const plan = computeImageGcPlan({
            candidates: [
                run('4', 'success', 4),
                run('3', 'success', 3),
                run('2', 'success', 2),
            ],
            rollbackTargetIds: ['2'],
            limit: 1,
        })

        expect(plan.keep).toEqual(['registry/app:2', 'registry/app:4'])
        expect(pruneImages(plan)).toEqual(['registry/app:3'])
    })

    it('prunes failed and cancelled images as soon as the window is full', () => {
        const plan = computeImageGcPlan({
            candidates: [
                run('4', 'success', 4),
                run('3', 'failed', 3),
                run('2', 'cancelled', 2),
                run('1', 'success', 1),
            ],
            limit: 2,
        })

        expect(plan.keep).toEqual(['registry/app:4', 'registry/app:1'])
        expect(pruneImages(plan)).toEqual(['registry/app:3', 'registry/app:2'])
    })

    it('keeps one image shared by a kept and a prunable deployment', () => {
        const plan = computeImageGcPlan({
            candidates: [
                run('3', 'success', 3, 'registry/app:shared'),
                run('2', 'failed', 2, 'registry/app:shared'),
                run('1', 'success', 1, 'registry/app:old'),
            ],
            limit: 1,
        })

        expect(plan.keep).toEqual(['registry/app:shared'])
        expect(pruneImages(plan)).toEqual(['registry/app:old'])
    })

    it('groups every row that recorded a pruned image', () => {
        const plan = computeImageGcPlan({
            candidates: [
                run('3', 'success', 3, 'registry/app:kept'),
                run('2', 'failed', 2, 'registry/app:dead'),
                run('1', 'cancelled', 1, 'registry/app:dead'),
            ],
            limit: 1,
        })

        expect(plan.prune).toEqual([
            {
                image: 'registry/app:dead',
                references: ['registry/app:dead'],
                deploymentIds: ['2', '1'],
            },
        ])
    })

    it('prunes the digest-pinned artifact as well as the tag', () => {
        const plan = computeImageGcPlan({
            candidates: [
                {
                    ...run('2', 'success', 2, 'deployer/svc:2-dockerfile'),
                    artifactImage: 'deployer/svc@sha256:two',
                },
                {
                    ...run('1', 'success', 1, 'deployer/svc:1-dockerfile'),
                    artifactImage: 'deployer/svc@sha256:one',
                },
            ],
            limit: 1,
        })

        // identity is the immutable digest; both references must go
        expect(plan.keep).toEqual(['deployer/svc@sha256:two'])
        expect(plan.prune).toEqual([
            {
                image: 'deployer/svc@sha256:one',
                references: [
                    'deployer/svc:1-dockerfile',
                    'deployer/svc@sha256:one',
                ],
                deploymentIds: ['1'],
            },
        ])
    })

    it('keeps a rollback row and its target together by digest', () => {
        const plan = computeImageGcPlan({
            candidates: [
                {
                    ...run('3', 'success', 3, 'deployer/svc:3-dockerfile'),
                    artifactImage: 'deployer/svc@sha256:three',
                },
                {
                    ...run('2', 'success', 2, 'deployer/svc:2-dockerfile'),
                    artifactImage: 'deployer/svc@sha256:two',
                },
                {
                    ...run('1', 'success', 1, 'deployer/svc:1-dockerfile'),
                    artifactImage: 'deployer/svc@sha256:two',
                },
            ],
            limit: 2,
        })

        expect(plan.keep).toEqual([
            'deployer/svc@sha256:three',
            'deployer/svc@sha256:two',
        ])
        expect(plan.prune).toEqual([])
    })

    it('ignores deployments that recorded no image', () => {
        const plan = computeImageGcPlan({
            candidates: [
                run('2', 'success', 2, null),
                run('1', 'success', 1, 'registry/app:1'),
            ],
            limit: 5,
        })

        expect(plan.keep).toEqual(['registry/app:1'])
        expect(plan.prune).toEqual([])
    })

    it('prunes nothing while at or below the limit', () => {
        const plan = computeImageGcPlan({
            candidates: [run('2', 'success', 2), run('1', 'success', 1)],
            limit: 5,
        })

        expect(plan.prune).toEqual([])
    })

    it('prunes nothing when GC is off (limit 0)', () => {
        const plan = computeImageGcPlan({
            candidates: [run('2', 'success', 2), run('1', 'success', 1)],
            limit: 0,
        })

        expect(plan.prune).toEqual([])
        expect(plan.keep).toHaveLength(2)
    })

    it('never prunes a tag that a kept row still references', () => {
        const plan = computeImageGcPlan({
            candidates: [
                {
                    ...run('2', 'success', 2, 'deployer/svc:stable'),
                    artifactImage: 'deployer/svc@sha256:two',
                },
                run('1', 'failed', 1, 'deployer/svc:stable'),
            ],
            limit: 1,
        })

        expect(plan.keep).toEqual(['deployer/svc@sha256:two'])
        expect(plan.prune).toEqual([])
    })

    it('prunes engine tags no row references (rows deleted by row retention)', () => {
        const plan = computeImageGcPlan({
            candidates: [run('2', 'success', 2)],
            unreferencedImages: ['deployer/svc:1-dockerfile'],
            limit: 5,
        })

        expect(plan.keep).toEqual(['registry/app:2'])
        expect(plan.prune).toEqual([
            {
                image: 'deployer/svc:1-dockerfile',
                references: ['deployer/svc:1-dockerfile'],
                deploymentIds: [],
            },
        ])
    })
})

describe('manifestArtifactImage', () => {
    it('reads the digest-pinned reference the build recorded', () => {
        expect(
            manifestArtifactImage({
                artifact: {
                    image: 'deployer/svc@sha256:abc',
                    digest: 'sha256:abc',
                },
            })
        ).toBe('deployer/svc@sha256:abc')
    })

    it('is null when the manifest has no usable artifact', () => {
        expect(manifestArtifactImage(null)).toBeNull()
        expect(manifestArtifactImage({})).toBeNull()
        expect(manifestArtifactImage({ artifact: { image: '   ' } })).toBeNull()
        expect(manifestArtifactImage({ artifact: 'nope' })).toBeNull()
    })
})
