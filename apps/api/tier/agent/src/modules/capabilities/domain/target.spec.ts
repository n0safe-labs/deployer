import { describe, expect, it } from 'vitest'

import { targetIdsOf } from './target'

describe('targetIdsOf', () => {
    it('captures scalar resource id keys and drops blank or non-string values', () => {
        expect(
            targetIdsOf({
                projectId: 'proj-1',
                serviceId: 'svc-1',
                environmentId: 'env-1',
                deploymentId: 'dep-1',
                targetDeploymentId: 'dep-0',
                databaseId: 'db-1',
                releaseSetId: 'rs-1',
                backupId: 'backup-1',
                replicas: 3,
            })
        ).toEqual({
            projectId: 'proj-1',
            serviceId: 'svc-1',
            environmentId: 'env-1',
            deploymentId: 'dep-1',
            targetDeploymentId: 'dep-0',
            databaseId: 'db-1',
            releaseSetId: 'rs-1',
            backupId: 'backup-1',
        })

        expect(
            targetIdsOf({
                projectId: '   ',
                serviceId: 42,
                deploymentId: '',
            })
        ).toEqual({})
        expect(targetIdsOf(undefined)).toEqual({})
    })

    it('captures validated non-empty serviceIds arrays in order', () => {
        expect(
            targetIdsOf({
                projectId: 'proj-1',
                serviceIds: ['svc-1', 'svc-2'],
                environment: 'production',
            })
        ).toEqual({
            projectId: 'proj-1',
            serviceIds: ['svc-1', 'svc-2'],
        })
    })

    it('ignores malformed or empty serviceIds arrays', () => {
        expect(targetIdsOf({ serviceIds: [] })).toEqual({})
        expect(targetIdsOf({ serviceIds: ['svc-1', ''] })).toEqual({})
        expect(targetIdsOf({ serviceIds: ['svc-1', 2] })).toEqual({})
        expect(targetIdsOf({ serviceIds: 'svc-1' })).toEqual({})
    })
})
