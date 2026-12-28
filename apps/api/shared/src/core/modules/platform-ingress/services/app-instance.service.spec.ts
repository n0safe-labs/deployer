import { createHash } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AppInstanceService } from './app-instance.service'

import type {
    AppInstanceRow,
    PlatformControlStoreShape,
} from '../../platform-control/platform-control.store'

const row: AppInstanceRow = {
    id: 'instance-1',
    label: 'managed',
    kind: 'managed',
    status: 'active',
    createdByUserId: null,
    lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

function fakeStore(overrides: Partial<Record<string, unknown>> = {}) {
    const createAppInstance = vi.fn(() => Effect.succeed(row))
    const findAppInstanceByTokenHash = vi.fn(() => Effect.succeed(row))
    const heartbeatAppInstance = vi.fn(() =>
        Effect.succeed(new Date('2026-01-02T00:00:00.000Z'))
    )
    const listAppInstances = vi.fn(() => Effect.succeed([row]))
    const revokeAppInstance = vi.fn(() => Effect.succeed(true))
    const sweepStaleAppInstances = vi.fn(() => Effect.void)
    const findManagedAppInstance = vi.fn(() => Effect.succeed(row))
    const store = {
        createAppInstance,
        findAppInstanceByTokenHash,
        heartbeatAppInstance,
        listAppInstances,
        revokeAppInstance,
        sweepStaleAppInstances,
        findManagedAppInstance,
        ...overrides,
    } as unknown as PlatformControlStoreShape
    return {
        store,
        createAppInstance,
        findAppInstanceByTokenHash,
        heartbeatAppInstance,
        listAppInstances,
        revokeAppInstance,
        sweepStaleAppInstances,
        findManagedAppInstance,
    }
}

describe('AppInstanceService over PlatformControlStore', () => {
    it('creates an instance and stores only the token hash', async () => {
        const { store, createAppInstance } = fakeStore()
        const service = new AppInstanceService.live(store)

        const minted = await Effect.runPromise(
            service.create({ label: 'managed', kind: 'managed' })
        )

        expect(minted.instanceId).toBe('instance-1')
        expect(minted.appToken).toMatch(/^[A-Za-z0-9_-]+$/)
        expect(createAppInstance).toHaveBeenCalledWith({
            label: 'managed',
            kind: 'managed',
            tokenHash: createHash('sha256')
                .update(minted.appToken)
                .digest('hex'),
            status: 'active',
            createdByUserId: null,
        })
    })

    it('verifies active tokens, rejects revoked rows, and delegates heartbeats', async () => {
        const { store, findAppInstanceByTokenHash, heartbeatAppInstance } =
            fakeStore()
        const service = new AppInstanceService.live(store)

        await expect(
            Effect.runPromise(service.verifyByToken('raw-token'))
        ).resolves.toEqual(row)
        expect(findAppInstanceByTokenHash).toHaveBeenCalledWith(
            createHash('sha256').update('raw-token').digest('hex')
        )

        const revoked = fakeStore({
            findAppInstanceByTokenHash: vi.fn(() =>
                Effect.succeed({ ...row, status: 'revoked' })
            ),
        })
        await expect(
            Effect.runPromise(
                new AppInstanceService.live(revoked.store).verifyByToken(
                    'raw-token'
                )
            )
        ).resolves.toBeNull()

        await expect(
            Effect.runPromise(service.heartbeat('raw-token'))
        ).resolves.toEqual(new Date('2026-01-02T00:00:00.000Z'))
        expect(heartbeatAppInstance).toHaveBeenCalledWith({
            tokenHash: createHash('sha256').update('raw-token').digest('hex'),
        })
    })

    it('lists instances, strips token hashes, revokes, sweeps stale rows, and finds the managed instance', async () => {
        const leaked = { ...row, tokenHash: 'secret-hash' }
        const { store, revokeAppInstance, sweepStaleAppInstances } =
            fakeStore({
                listAppInstances: vi.fn(() => Effect.succeed([leaked])),
                findManagedAppInstance: vi.fn(() => Effect.succeed(leaked)),
            })
        const service = new AppInstanceService.live(store)

        const listed = await Effect.runPromise(service.list())
        expect(listed).toEqual([row])
        expect(listed[0]).not.toHaveProperty('tokenHash')

        await expect(
            Effect.runPromise(service.revoke('instance-1'))
        ).resolves.toBe(true)
        expect(revokeAppInstance).toHaveBeenCalledWith('instance-1')

        const now = new Date('2026-02-01T00:00:00.000Z')
        await Effect.runPromise(service.sweepStale(now))
        expect(sweepStaleAppInstances).toHaveBeenCalledWith(now)

        await expect(
            Effect.runPromise(service.findManaged())
        ).resolves.toEqual(row)
    })
})
