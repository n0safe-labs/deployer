import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type { PermissionCatalogue } from '@deployer/auth/permissions'

import { RemotePermissionStore } from './remote-permission-store'
import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from './role-catalog/role-catalog'

const catalogue = (
    epoch: number,
    roles: PermissionCatalogue['roles'] = [
        { name: 'admin', permissions: ['user:read'] },
    ]
): PermissionCatalogue => ({ epoch, roles })

describe('RemotePermissionStore', () => {
    afterEach(() => {
        clearRoleSnapshot()
    })

    it('returns what identity serves', async () => {
        const served = catalogue(3)
        const store = new RemotePermissionStore(() => Effect.succeed(served))

        await expect(Effect.runPromise(store.snapshot())).resolves.toBe(served)
    })

    it('keeps the Effect-native failure type on snapshot', async () => {
        const store = new RemotePermissionStore(() =>
            Effect.succeed(catalogue(4, []))
        )

        const failure = await Effect.runPromise(Effect.flip(store.snapshot()))
        expect(failure.message).toMatch(/empty role catalogue/)
    })

    it('refuses an empty catalogue, so the refresher keeps its previous snapshot', async () => {
        const store = new RemotePermissionStore(() =>
            Effect.succeed(catalogue(4, []))
        )

        await expect(Effect.runPromise(store.snapshot())).rejects.toThrow(
            /empty role catalogue/
        )
    })

    it('refuses an invalid epoch', async () => {
        for (const epoch of [-1, 1.5, Number.NaN]) {
            const store = new RemotePermissionStore(() =>
                Effect.succeed(catalogue(epoch))
            )
            await expect(Effect.runPromise(store.snapshot())).rejects.toThrow(
                /invalid authz epoch/
            )
        }
    })

    it('refuses an epoch that goes backwards (a lagging replica must not re-grant a revoked permission)', async () => {
        let next = catalogue(9)
        const store = new RemotePermissionStore(() => Effect.succeed(next))

        await Effect.runPromise(store.snapshot())
        next = catalogue(8)

        await expect(Effect.runPromise(store.snapshot())).rejects.toThrow(
            /behind the 9/
        )
    })

    it('accepts the same epoch again and a newer one', async () => {
        let next = catalogue(5)
        const store = new RemotePermissionStore(() => Effect.succeed(next))

        await Effect.runPromise(store.snapshot())
        await expect(
            Effect.runPromise(store.snapshot())
        ).resolves.toMatchObject({ epoch: 5 })

        next = catalogue(6)
        await expect(
            Effect.runPromise(store.snapshot())
        ).resolves.toMatchObject({ epoch: 6 })
    })

    it('decides from the INSTALLED snapshot, with no network call per decision', async () => {
        let fetches = 0
        const store = new RemotePermissionStore(() => {
            fetches += 1
            return Effect.succeed(catalogue(1))
        })
        installRoleSnapshot(1, [{ name: 'ops', permissions: ['service:deploy'] }])

        const granted = await Effect.runPromise(
            store.capabilities(
                { id: 'u1', role: 'ops' },
                { kind: 'platform' }
            )
        )

        expect(granted.permissions).toContain('service:deploy')
        expect(fetches).toBe(0)
    })
})
