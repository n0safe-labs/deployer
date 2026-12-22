import { describe, expect, it } from 'vitest'

import {
    managedDatabaseNonDockerOperationBodySchema,
    managedDatabaseRuntimeResourceSchema,
} from '@deployer/runtime-contracts/modules/database/non-docker-lifecycle'
import { databaseContract } from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

const routes = collectContractRoutes(databaseContract)
const nonDockerRoutes = routes
    .filter((route) => route.path.includes('/non-docker'))
    .map(routeKey)
    .sort()

describe('managed database non-Docker lifecycle contract', () => {
    it('pins the operator lifecycle routes under /databases', () => {
        expect(nonDockerRoutes).toEqual(
            [
                'POST /databases/{}/non-docker/provision',
                'POST /databases/{}/non-docker/update',
                'DELETE /databases/{}/non-docker',
                'POST /databases/{}/non-docker/reconcile',
                'GET /databases/{}/non-docker/status',
                'GET /databases/non-docker/resources',
            ].sort()
        )
    })

    it('rejects caller-supplied tenant ids and accepts provider options', () => {
        expect(
            managedDatabaseNonDockerOperationBodySchema.safeParse({
                provider: 'nomad',
                organizationId: 'other-org',
            }).success
        ).toBe(false)
        expect(
            managedDatabaseNonDockerOperationBodySchema.parse({
                provider: 'kubernetes',
                namespace: 'prod',
                idempotencyKey: 'provision-1',
            })
        ).toEqual({
            provider: 'kubernetes',
            namespace: 'prod',
            idempotencyKey: 'provision-1',
        })
    })

    it('describes persisted operation outcomes without credentials', () => {
        const now = new Date('2026-01-05T00:00:00.000Z')
        const resource = managedDatabaseRuntimeResourceSchema.parse({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            organizationId: 'org-1',
            managedDatabaseId: '66666666-6666-4666-8666-666666666666',
            provider: 'kubernetes',
            status: 'active',
            clusterId: null,
            namespace: 'default',
            externalName: 'deployer-db-6666666666664666',
            externalUid: 'uid-1',
            externalGeneration: 1,
            externalVolumeName: 'deployer-db-6666666666664666-data',
            specHash: 'a'.repeat(64),
            revision: 1,
            refusalCode: null,
            dependency: null,
            manualPath: null,
            error: null,
            lastOperationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            metadata: {},
            createdAt: now,
            updatedAt: now,
        })
        expect(resource.status).toBe('active')
        expect(JSON.stringify(resource)).not.toContain('password')
    })
})
