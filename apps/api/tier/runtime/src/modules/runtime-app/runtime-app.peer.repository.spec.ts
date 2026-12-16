import { describe, expect, it } from 'vitest'

import type {
    RuntimeAppPeerGrantRow,
    RuntimeAppPeerKeyRow,
} from '@deployer/schema/global/runtime/runtime-app-peer'

import {
    RuntimeAppPeerRepository,
    type RuntimeAppPeerRepositoryShape,
} from './runtime-app.peer.repository'

const NOW = new Date('2026-12-16T00:00:00.000Z')

const grant: RuntimeAppPeerGrantRow = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-1',
    projectId: null,
    environmentId: null,
    sourceServiceId: '22222222-2222-4222-8222-222222222222',
    targetServiceId: '33333333-3333-4333-8333-333333333333',
    allowedScopes: ['peer.read'],
    allowedAudiences: ['peer'],
    status: 'active',
    enabled: true,
    expiresAt: null,
    createdBy: 'user-1',
    reason: null,
    revision: 1,
    createdAt: NOW,
    updatedAt: NOW,
}

const key: RuntimeAppPeerKeyRow = {
    id: '44444444-4444-4444-8444-444444444444',
    organizationId: 'org-1',
    grantId: grant.id,
    sourceServiceId: grant.sourceServiceId,
    targetServiceId: grant.targetServiceId,
    keyId: 'pk_1',
    keyHash: 'a'.repeat(64),
    algorithm: 'hmac-sha256',
    status: 'active',
    generation: 1,
    notBefore: NOW,
    expiresAt: null,
    metadata: null,
    createdAt: NOW,
    updatedAt: NOW,
}

function fakeDatabase(options: {
    readonly selectResults?: readonly unknown[][]
    readonly insertResults?: readonly unknown[][]
}) {
    const selectResults = [...(options.selectResults ?? [])]
    const insertResults = [...(options.insertResults ?? [])]
    const calls: { readonly operation: string; readonly values?: unknown }[] =
        []
    let lastValues: unknown
    let lastTable: unknown
    const builder: Record<string, unknown> = {}
    const nextSelect = () => Promise.resolve(selectResults.shift() ?? [])
    const nextInsert = () => Promise.resolve(insertResults.shift() ?? [])
    Object.assign(builder, {
        select: () => {
            calls.push({ operation: 'select' })
            return builder
        },
        from: (table: unknown) => {
            lastTable = table
            return builder
        },
        where: () => builder,
        orderBy: () => builder,
        limit: () => nextSelect(),
        insert: () => {
            calls.push({ operation: 'insert' })
            return builder
        },
        values: (values: unknown) => {
            lastValues = values
            calls.push({ operation: 'values', values })
            return builder
        },
        returning: () => {
            calls.push({ operation: 'returning' })
            return nextInsert()
        },
        update: () => {
            calls.push({ operation: 'update' })
            return builder
        },
        set: () => builder,
        then: (
            resolve: (value: unknown) => unknown,
            reject: (reason: unknown) => unknown
        ) => nextSelect().then(resolve, reject),
    })
    return {
        database: { db: builder },
        calls,
        last: () => ({ values: lastValues, table: lastTable }),
    }
}

function repo(database: unknown): RuntimeAppPeerRepositoryShape {
    return new RuntimeAppPeerRepository.live({
        db: database,
    } as never) as unknown as RuntimeAppPeerRepositoryShape
}

describe('runtime-app peer repository SQL mapping', () => {
    it('returns a grant row and feeds rows to keysForGrant', async () => {
        const fake = fakeDatabase({
            selectResults: [[grant], [key]],
        })
        const repository = repo((fake.database as { db: unknown }).db)
        await expect(
            repository.findGrant({
                organizationId: 'org-1',
                projectId: 'prj-1',
                environmentId: 'env-1',
                sourceServiceId: grant.sourceServiceId,
                targetServiceId: grant.targetServiceId,
            })
        ).resolves.toEqual(grant)
        await expect(repository.keysForGrant(grant.id)).resolves.toEqual([key])
    })

    it('inserts a derived key row and records revocation/audit rows', async () => {
        const fake = fakeDatabase({
            insertResults: [[{ ...key, keyId: 'pk_2', generation: 2 }], [], []],
            selectResults: [[{ id: 'rev_1' }]],
        })
        const repository = repo((fake.database as { db: unknown }).db)
        const inserted = await repository.insertKey({
            organizationId: key.organizationId,
            grantId: key.grantId,
            sourceServiceId: key.sourceServiceId,
            targetServiceId: key.targetServiceId,
            keyId: 'pk_2',
            keyHash: key.keyHash,
            algorithm: 'hmac-sha256',
            status: 'active',
            generation: 2,
            notBefore: NOW,
            expiresAt: null,
            metadata: null,
        })
        expect(inserted.keyId).toBe('pk_2')
        await expect(
            repository.isRevoked({
                organizationId: 'org-1',
                grantId: grant.id,
                keyId: 'pk_1',
                jti: 'jti_1',
                sourceServiceId: grant.sourceServiceId,
                targetServiceId: grant.targetServiceId,
                deploymentId: 'dep_1',
            })
        ).resolves.toBe(true)
        await repository.recordAudit({
            organizationId: 'org-1',
            action: 'auth.peer.assert',
            resourceType: 'peer_grant',
            resourceId: grant.id,
            outcome: 'allowed',
        })
        expect(
            fake.calls.filter((call) => call.operation === 'insert').length
        ).toBeGreaterThanOrEqual(2)
    })
})
