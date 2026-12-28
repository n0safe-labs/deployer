import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { StorageFailure } from '../../database/storage'
import {
    MANAGED_WEB_APP_ENABLED_KEY,
    MANAGED_WEB_ORIGIN_KEY,
    MANAGED_WEB_TUNNEL_HOSTNAME_KEY,
    MANAGED_WEB_TUNNEL_ID_KEY,
    MANAGED_WEB_TUNNEL_PROVIDER_KEY,
    PlatformConfigService,
} from './platform-config.service'

import type { PlatformControlStoreShape } from '../../platform-control/platform-control.store'

function fakeStore(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial))
    const calls: string[] = []
    const getConfig = vi.fn((key: string) => {
        calls.push(`get:${key}`)
        const value = values.get(key)
        return Effect.succeed(
            value === undefined
                ? null
                : { value, updatedAt: new Date(), updatedBy: null }
        )
    })
    const upsertConfig = vi.fn(
        (input: { key: string; value: string; description?: string | null }) => {
            calls.push(`upsert:${input.key}`)
            values.set(input.key, input.value)
            return Effect.succeed({ updatedAt: new Date() })
        }
    )
    const deleteConfig = vi.fn((key: string) => {
        calls.push(`delete:${key}`)
        const value = values.get(key) ?? null
        values.delete(key)
        return Effect.succeed({ value })
    })
    const store = {
        getConfig,
        upsertConfig,
        deleteConfig,
    } as unknown as PlatformControlStoreShape
    return { store, values, calls, getConfig, upsertConfig, deleteConfig }
}

describe('PlatformConfigService over PlatformControlStore', () => {
    it('seeds the managed-web flag from the env when no stored value exists', async () => {
        const { store, values } = fakeStore()
        const service = new PlatformConfigService.live(store, () => true)

        await expect(
            Effect.runPromise(service.isManagedWebAppEnabled())
        ).resolves.toBe(true)
        expect(values.get(MANAGED_WEB_APP_ENABLED_KEY)).toBe('true')

        const stored = new PlatformConfigService.live(store, () => false)
        await expect(
            Effect.runPromise(stored.isManagedWebAppEnabled())
        ).resolves.toBe(true)
    })

    it('normalizes and persists the custom origin, and clears it with null', async () => {
        const { store, values, calls } = fakeStore({
            [MANAGED_WEB_ORIGIN_KEY]: 'https://Example.COM/',
        })
        const service = new PlatformConfigService.live(store, () => false)

        await expect(
            Effect.runPromise(service.getManagedWebOrigin())
        ).resolves.toBe('example.com')

        await Effect.runPromise(service.setManagedWebOrigin('HTTPS://Foo.Bar/'))
        expect(values.get(MANAGED_WEB_ORIGIN_KEY)).toBe('foo.bar')

        await Effect.runPromise(service.setManagedWebOrigin(null))
        expect(values.has(MANAGED_WEB_ORIGIN_KEY)).toBe(false)
        expect(calls).toContain(`delete:${MANAGED_WEB_ORIGIN_KEY}`)
    })

    it('stores the tunnel identity, normalizes its hostname, and clears it', async () => {
        const { store, values } = fakeStore()
        const service = new PlatformConfigService.live(store, () => false)

        await Effect.runPromise(
            service.setManagedWebTunnel({
                tunnelId: 'tunnel-1',
                hostname: 'https://Tun.Example.com/',
                providerId: 'provider-1',
            })
        )
        expect(values.get(MANAGED_WEB_TUNNEL_ID_KEY)).toBe('tunnel-1')
        expect(values.get(MANAGED_WEB_TUNNEL_HOSTNAME_KEY)).toBe(
            'tun.example.com'
        )
        expect(values.get(MANAGED_WEB_TUNNEL_PROVIDER_KEY)).toBe('provider-1')
        await expect(
            Effect.runPromise(service.getManagedWebTunnel())
        ).resolves.toEqual({
            tunnelId: 'tunnel-1',
            hostname: 'tun.example.com',
            providerId: 'provider-1',
        })

        await Effect.runPromise(service.clearManagedWebTunnel())
        await expect(
            Effect.runPromise(service.getManagedWebTunnel())
        ).resolves.toBeNull()
    })

    it('treats an unreadable store as absent for reads and falls back to the seed', async () => {
        const store = {
            getConfig: vi.fn(() =>
                Effect.fail(new StorageFailure({ cause: new Error('offline') }))
            ),
            upsertConfig: vi.fn(() => Effect.void),
            deleteConfig: vi.fn(() => Effect.void),
        } as unknown as PlatformControlStoreShape
        const service = new PlatformConfigService.live(store, () => true)

        await expect(
            Effect.runPromise(service.getManagedWebOrigin())
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(service.isManagedWebAppEnabled())
        ).resolves.toBe(true)
    })
})
