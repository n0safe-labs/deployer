import { afterEach, describe, expect, it } from 'vitest'

import { clearRoleSnapshot, installRoleSnapshot } from './role-catalog'
import { RemotePermissionStore } from './remote-permission-store'

import type { PermissionCatalogue } from '@deployer/auth/permissions'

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
        const store = new RemotePermissionStore(() => Promise.resolve(served))

        await expect(store.snapshot()).resolves.toBe(served)
    })

    it('refuses an empty catalogue, so the refresher keeps its previous snapshot', async () => {
        const store = new RemotePermissionStore(() =>
            Promise.resolve(catalogue(4, []))
        )

        await expect(store.snapshot()).rejects.toThrow(/empty role catalogue/)
    })

    it('refuses an invalid epoch', async () => {
        for (const epoch of [-1, 1.5, Number.NaN]) {
            const store = new RemotePermissionStore(() =>
                Promise.resolve(catalogue(epoch))
            )
            await expect(store.snapshot()).rejects.toThrow(/invalid authz epoch/)
        }
    })

    it('refuses an epoch that goes backwards (a lagging replica must not re-grant a revoked permission)', async () => {
        let next = catalogue(9)
        const store = new RemotePermissionStore(() => Promise.resolve(next))

        await store.snapshot()
        next = catalogue(8)

        await expect(store.snapshot()).rejects.toThrow(/behind the 9/)
    })

    it('accepts the same epoch again and a newer one', async () => {
        let next = catalogue(5)
        const store = new RemotePermissionStore(() => Promise.resolve(next))

        await store.snapshot()
        await expect(store.snapshot()).resolves.toMatchObject({ epoch: 5 })

        next = catalogue(6)
        await expect(store.snapshot()).resolves.toMatchObject({ epoch: 6 })
    })

    it('decides from the INSTALLED snapshot, with no network call per decision', async () => {
        let fetches = 0
        const store = new RemotePermissionStore(() => {
            fetches += 1
            return Promise.resolve(catalogue(1))
        })
        installRoleSnapshot(1, [{ name: 'ops', permissions: ['service:deploy'] }])

        const granted = await store.capabilities(
            { id: 'u1', role: 'ops' } as never,
            { kind: 'platform' } as never
        )

        expect(granted.permissions).toContain('service:deploy')
        expect(fetches).toBe(0)
    })
})
