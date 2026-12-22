import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ApiKeyRepository } from './api-key.repository'

/** Pull bound parameter strings out of a Drizzle SQL condition (tests only). */
function conditionValues(condition: unknown, acc: string[] = []): string[] {
    if (condition === null || typeof condition !== 'object') return acc
    const node = condition as {
        constructor?: { name?: string }
        queryChunks?: unknown[]
        value?: unknown
    }
    if (Array.isArray(node.queryChunks)) {
        for (const chunk of node.queryChunks) conditionValues(chunk, acc)
    }
    if (node.constructor?.name === 'Param' && typeof node.value === 'string') {
        acc.push(node.value)
    }
    return acc
}

const storedRow = {
    id: 'k1',
    name: 'ci',
    start: 'dk_abc',
    key: 'hash',
    userId: 'owner-a',
    referenceId: 'owner-a',
    configId: 'default',
    organizationId: 'org-a',
    metadata: JSON.stringify({ credentialRole: 'viewer' }),
    permissions: JSON.stringify({ project: ['read'] }),
    scopeType: 'platform',
    scopeId: null,
    scopeProjectId: null,
    rotatedFromId: null,
    rotatedToId: null,
    rotationEndsAt: null,
    expiresAt: null,
    createdAt: new Date('2026-11-18T00:00:00.000Z'),
    updatedAt: new Date('2026-11-18T00:00:00.000Z'),
    lastRequest: null,
    enabled: true,
    revokedAt: null,
    ipAllowlist: ['10.0.0.0/8'],
}

function makeDb(
    options: {
        readonly ownerId?: string
        readonly organizationId?: string
    } = {}
) {
    const ownerId = options.ownerId ?? 'owner-a'
    const organizationId = options.organizationId ?? 'org-a'
    const writes: {
        readonly set: Record<string, unknown>
        readonly values: string[]
    }[] = []

    const matches = (condition: unknown) => {
        const values = conditionValues(condition)
        return (
            values.includes('k1') &&
            values.includes(ownerId) &&
            values.includes(organizationId)
        )
    }

    const db = {
        select: vi.fn(() => ({
            from: () => ({
                where: (condition: unknown) => ({
                    limit: () =>
                        Promise.resolve(matches(condition) ? [storedRow] : []),
                    orderBy: () =>
                        Promise.resolve(matches(condition) ? [storedRow] : []),
                }),
            }),
        })),
        update: vi.fn(() => ({
            set: (set: Record<string, unknown>) => ({
                where: (condition: unknown) => ({
                    returning: () => {
                        const values = conditionValues(condition)
                        writes.push({ set, values })
                        return Promise.resolve(
                            matches(condition) ? [{ id: 'k1' }] : []
                        )
                    },
                }),
            }),
        })),
    }
    return { db, writes }
}

const withDb = <A, E>(effect: Effect.Effect<A, E, DatabasePort>, db: unknown) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

describe('ApiKeyRepository allowlist and tenant scoping', () => {
    it('reads the persisted ipAllowlist into the view', async () => {
        const { db } = makeDb()
        const row = await runWithTenant('org-a', () =>
            withDb(new ApiKeyRepository.live().findById('k1', 'owner-a'), db)
        )

        expect(row).toMatchObject({
            id: 'k1',
            role: 'viewer',
            permissions: ['project:read'],
            ipAllowlist: ['10.0.0.0/8'],
        })
    })

    it('writes ipAllowlist on updateCredentials and keeps only allowlisted columns', async () => {
        const { db, writes } = makeDb()
        const outcome = await runWithTenant('org-a', () =>
            withDb(
                new ApiKeyRepository.live().updateCredentials('k1', 'owner-a', {
                    ipAllowlist: ['10.0.0.0/8', '2001:db8::/32'],
                }),
                db
            )
        )

        expect(outcome).toBe('updated')
        expect(writes).toHaveLength(1)
        expect(writes[0]?.set.ipAllowlist).toEqual([
            '10.0.0.0/8',
            '2001:db8::/32',
        ])
        expect(writes[0]?.values).toEqual(
            expect.arrayContaining(['k1', 'owner-a', 'org-a'])
        )
    })

    it('denies cross-owner and cross-tenant reads and mutations', async () => {
        const { db: ownDb } = makeDb()
        const repository = new ApiKeyRepository.live()

        const crossOwner = await runWithTenant('org-a', () =>
            withDb(repository.findById('k1', 'owner-b'), ownDb)
        )
        const crossTenant = await runWithTenant('org-b', () =>
            withDb(repository.findById('k1', 'owner-a'), ownDb)
        )
        expect(crossOwner).toBeNull()
        expect(crossTenant).toBeNull()

        const { db: updateDb } = makeDb()
        const deniedOwner = await runWithTenant('org-a', () =>
            withDb(
                repository.updateCredentials('k1', 'owner-b', {
                    ipAllowlist: ['10.0.0.0/8'],
                }),
                updateDb
            )
        )
        const deniedTenant = await runWithTenant('org-b', () =>
            withDb(
                repository.updateCredentials('k1', 'owner-a', {
                    ipAllowlist: ['10.0.0.0/8'],
                }),
                updateDb
            )
        )
        expect(deniedOwner).toBe('missing')
        expect(deniedTenant).toBe('missing')

        const rotationRead = await runWithTenant('org-b', () =>
            withDb(repository.findForRotation('k1'), ownDb)
        )
        expect(rotationRead).toBeNull()
    })
})
