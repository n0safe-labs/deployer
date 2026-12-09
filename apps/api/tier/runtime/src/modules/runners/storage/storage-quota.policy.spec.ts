import { describe, expect, it } from 'vitest'

import {
    evaluateStorageQuota,
    serviceStorageLimitBytes,
} from './storage-quota.policy'

const GIB = 1024 ** 3

describe('storage quota policy', () => {
    it('reads the service limit from the resource settings', () => {
        expect(serviceStorageLimitBytes({ defaultStorageLimit: '10GiB' })).toBe(
            10 * GIB
        )
        expect(serviceStorageLimitBytes({})).toBe(10 * GIB)
        expect(serviceStorageLimitBytes({ defaultStorageLimit: 'nope' })).toBe(
            10 * GIB
        )
    })

    it('allows a deploy below both ceilings', () => {
        expect(
            evaluateStorageQuota({
                projectLimitBytes: 10 * GIB,
                serviceLimitBytes: 5 * GIB,
                projectUsedBytes: 2 * GIB,
                serviceUsedBytes: 1 * GIB,
                artifactBytes: 100,
                newVolumeBytes: null,
            })
        ).toBeNull()
    })

    it('refuses a project that the artifact would push over its quota', () => {
        const violation = evaluateStorageQuota({
            projectLimitBytes: 10 * GIB,
            serviceLimitBytes: null,
            projectUsedBytes: 10 * GIB - 50,
            serviceUsedBytes: null,
            artifactBytes: 100,
            newVolumeBytes: null,
        })

        expect(violation).toMatchObject({
            scope: 'project',
            limit: 10 * GIB,
            requested: 10 * GIB + 50,
        })
        expect(violation?.reason).toContain('storage quota')
    })

    it('reserves a new volume against the service limit', () => {
        const violation = evaluateStorageQuota({
            projectLimitBytes: 100 * GIB,
            serviceLimitBytes: 2 * GIB,
            projectUsedBytes: 0,
            serviceUsedBytes: null,
            artifactBytes: null,
            newVolumeBytes: 3 * GIB,
        })

        expect(violation).toMatchObject({
            scope: 'service',
            limit: 2 * GIB,
            requested: 3 * GIB,
        })
    })

    it('does not invent a service usage when only an existing volume is unmeasured', () => {
        expect(
            evaluateStorageQuota({
                projectLimitBytes: 100 * GIB,
                serviceLimitBytes: 2 * GIB,
                projectUsedBytes: 1 * GIB,
                serviceUsedBytes: null,
                artifactBytes: null,
                newVolumeBytes: null,
            })
        ).toBeNull()
    })

    it('does not decide when the project has no measurement', () => {
        expect(
            evaluateStorageQuota({
                projectLimitBytes: 1,
                serviceLimitBytes: null,
                projectUsedBytes: null,
                serviceUsedBytes: null,
                artifactBytes: 100,
                newVolumeBytes: 100,
            })
        ).toBeNull()
    })
})
