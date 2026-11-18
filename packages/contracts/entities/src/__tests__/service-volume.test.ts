import { describe, expect, it } from 'vitest'

import {
    parseVolumeMount,
    planVolumeLifecycle,
    previewVolumeName,
    resolvePreviewServiceVolumes,
    resolveSavedServiceVolumes,
    serviceVolumeSchema,
    stableVolumeName,
} from '@/entities/configuration/service-volume.schema'

const SERVICE = '11111111-2222-4333-8444-555555555555'

describe('stableVolumeName', () => {
    it('is keyed by the service id and mount path, not the service name', () => {
        expect(stableVolumeName(SERVICE, '/data')).toBe(
            stableVolumeName(SERVICE, '/data')
        )
        expect(stableVolumeName(SERVICE, '/data')).toBe(
            'deployer_11111111_data'
        )
        expect(stableVolumeName(SERVICE, '/var/lib/data')).not.toBe(
            stableVolumeName(SERVICE, '/data')
        )
        expect(stableVolumeName('another-service', '/data')).not.toBe(
            stableVolumeName(SERVICE, '/data')
        )
    })
})

describe('parseVolumeMount (legacy `[source:]target[:ro]` specs)', () => {
    it('gives an anonymous mount a stable derived name', () => {
        expect(parseVolumeMount('/data', SERVICE)).toEqual({
            name: 'deployer_11111111_data',
            mountPath: '/data',
            source: null,
            type: 'volume',
            readOnly: false,
            shareWithPreviews: false,
        })
    })

    it('keeps host paths as bind mounts and names as volumes', () => {
        expect(parseVolumeMount('/srv/data:/data:ro', SERVICE)).toMatchObject({
            name: '/srv/data',
            source: '/srv/data',
            type: 'bind',
            readOnly: true,
        })
        expect(parseVolumeMount('cache:/cache', SERVICE)).toMatchObject({
            name: 'cache',
            source: 'cache',
            type: 'volume',
            readOnly: false,
        })
    })

    it('drops an unparseable spec instead of guessing', () => {
        expect(parseVolumeMount('data', SERVICE)).toBeNull()
        expect(parseVolumeMount('a:b:c:d', SERVICE)).toBeNull()
        expect(parseVolumeMount('   ', SERVICE)).toBeNull()
    })
})

describe('resolveSavedServiceVolumes', () => {
    it('merges the typed field with the legacy strings', () => {
        expect(
            resolveSavedServiceVolumes(
                {
                    volumeMounts: ['/cache'],
                    volumes: [
                        {
                            mountPath: '/data',
                            type: 'nfs',
                            source: 'nas.local:/export',
                        },
                    ],
                },
                SERVICE
            )
        ).toEqual([
            {
                name: 'nas.local:/export',
                mountPath: '/data',
                source: 'nas.local:/export',
                type: 'nfs',
                readOnly: false,
                shareWithPreviews: false,
            },
            {
                name: 'deployer_11111111_cache',
                mountPath: '/cache',
                source: null,
                type: 'volume',
                readOnly: false,
                shareWithPreviews: false,
            },
        ])
    })

    it('prefers the typed entry over a legacy spec naming the same volume', () => {
        const resolved = resolveSavedServiceVolumes(
            { volumeMounts: '/data:ro', volumes: [{ mountPath: '/data' }] },
            SERVICE
        )
        expect(resolved).toHaveLength(1)
        expect(resolved[0]?.readOnly).toBe(false)
    })

    it('ignores a typed entry that does not validate', () => {
        expect(
            resolveSavedServiceVolumes(
                { volumes: [{ mountPath: 'relative' }] },
                SERVICE
            )
        ).toEqual([])
    })

    it('accepts nothing for a null config', () => {
        expect(resolveSavedServiceVolumes(null, SERVICE)).toEqual([])
    })
})

describe('planVolumeLifecycle (create on deploy, keep on update)', () => {
    const volumes = resolveSavedServiceVolumes(
        {
            volumes: [
                { mountPath: '/data' },
                { mountPath: '/srv', type: 'bind', source: '/srv' },
            ],
        },
        SERVICE
    )
    const actions = (
        phase: 'deploy' | 'update' | 'teardown',
        deleteVolumes?: boolean
    ) =>
        planVolumeLifecycle(
            volumes,
            phase,
            deleteVolumes === undefined ? undefined : { deleteVolumes }
        ).map((step) => step.action)

    it('creates Docker volumes on deploy and keeps host data', () => {
        expect(actions('deploy')).toEqual(['create', 'keep'])
    })

    it('keeps every volume on update', () => {
        expect(actions('update')).toEqual(['keep', 'keep'])
    })

    it('keeps on teardown unless deletion was asked for', () => {
        expect(actions('teardown')).toEqual(['keep', 'keep'])
        expect(actions('teardown', true)).toEqual(['delete', 'keep'])
    })
})

describe('resolvePreviewServiceVolumes (DEPLOY-125)', () => {
    const volumes = resolveSavedServiceVolumes(
        {
            volumes: [
                { mountPath: '/data' },
                { mountPath: '/shared', shareWithPreviews: true },
                { mountPath: '/srv', type: 'bind', source: '/srv' },
            ],
        },
        SERVICE
    )

    it('suffixes each preview volume with the preview key', () => {
        const { volumes: preview, rejected } = resolvePreviewServiceVolumes(
            volumes,
            'pr-12'
        )
        expect(preview.map((volume) => volume.name)).toEqual([
            'deployer_11111111_data_preview_pr_12',
            'deployer_11111111_shared',
        ])
        expect(rejected).toEqual([
            {
                name: '/srv',
                reason: 'bind storage is shared by every environment; set shareWithPreviews to mount it in previews',
            },
        ])
    })

    it('gives two previews of one service separate volumes', () => {
        expect(
            previewVolumeName(stableVolumeName(SERVICE, '/data'), 'pr-12')
        ).not.toBe(
            previewVolumeName(stableVolumeName(SERVICE, '/data'), 'pr-13')
        )
    })
})

describe('serviceVolumeSchema', () => {
    it('requires an absolute container path', () => {
        expect(
            serviceVolumeSchema.safeParse({ mountPath: 'data' }).success
        ).toBe(false)
        expect(
            serviceVolumeSchema.safeParse({ mountPath: '/data' }).success
        ).toBe(true)
    })
})
