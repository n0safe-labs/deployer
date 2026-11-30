import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    assertRouteTarget,
    assertUdpRoute,
    assertValueScope,
    normalizeScope,
} from './ingress.service'

/** The typed failure, or null when the effect succeeds. `runPromise` rejects on a failure. */
const failure = async (effect: Effect.Effect<unknown, unknown>) => {
    try {
        await Effect.runPromise(effect)
        return null
    } catch (error) {
        return error
    }
}

describe('middleware scope rules', () => {
    it('keeps the scope triple consistent', async () => {
        await expect(
            Effect.runPromise(normalizeScope({ scopeKind: 'global' }))
        ).resolves.toEqual({
            scopeKind: 'global',
            groupId: null,
            serviceId: null,
        })
        await expect(
            Effect.runPromise(
                normalizeScope({ scopeKind: 'service', serviceId: 's1' })
            )
        ).resolves.toMatchObject({ scopeKind: 'service', serviceId: 's1' })

        expect(
            await failure(
                normalizeScope({ scopeKind: 'global', groupId: 'g1' })
            )
        ).not.toBeNull()
        expect(
            await failure(normalizeScope({ scopeKind: 'group' }))
        ).not.toBeNull()
        expect(
            await failure(
                normalizeScope({ scopeKind: 'service', serviceId: null })
            )
        ).not.toBeNull()
    })

    it('refuses a value more specific than its definition', async () => {
        const globalDefinition = { scopeKind: 'global' as const, groupId: null }
        expect(
            await failure(
                assertValueScope(globalDefinition, {
                    scopeKind: 'service',
                    serviceId: 's1',
                })
            )
        ).not.toBeNull()

        const groupDefinition = {
            scopeKind: 'group' as const,
            groupId: 'g1',
        }
        expect(
            await failure(
                assertValueScope(groupDefinition, {
                    scopeKind: 'group',
                    groupId: 'g2',
                })
            )
        ).not.toBeNull()
        await expect(
            Effect.runPromise(
                assertValueScope(groupDefinition, {
                    scopeKind: 'group',
                    groupId: 'g1',
                })
            )
        ).resolves.toBeUndefined()

        // A group value on a service definition is allowed: the preview passes the service's group.
        await expect(
            Effect.runPromise(
                assertValueScope(
                    { scopeKind: 'service', groupId: null },
                    { scopeKind: 'group', groupId: 'g1' }
                )
            )
        ).resolves.toBeUndefined()
    })
})

describe('route target rules', () => {
    it('accepts a port on the overlay or an external http(s) origin', async () => {
        await expect(
            Effect.runPromise(
                assertRouteTarget({ protocol: 'http', port: 3000 })
            )
        ).resolves.toBeUndefined()
        await expect(
            Effect.runPromise(
                assertRouteTarget({
                    protocol: 'http',
                    externalUrl: 'https://static.affluences.media',
                })
            )
        ).resolves.toBeUndefined()
    })

    it('refuses a route with neither target, and an external route with a port or split', async () => {
        expect(
            await failure(assertRouteTarget({ protocol: 'http' }))
        ).not.toBeNull()
        expect(
            await failure(
                assertRouteTarget({
                    protocol: 'http',
                    externalUrl: 'https://static.affluences.media',
                    port: 443,
                })
            )
        ).not.toBeNull()
        expect(
            await failure(
                assertRouteTarget({
                    protocol: 'http',
                    externalUrl: 'https://static.affluences.media',
                    split: { backends: [] },
                })
            )
        ).not.toBeNull()
        expect(
            await failure(
                assertRouteTarget({
                    protocol: 'udp',
                    externalUrl: 'https://static.affluences.media',
                })
            )
        ).not.toBeNull()
    })

    it('refuses an external origin that is not http(s)', async () => {
        for (const externalUrl of [
            'ftp://cdn.example.dev',
            'static.affluences.media',
            'https://',
        ]) {
            expect(
                await failure(
                    assertRouteTarget({ protocol: 'http', externalUrl })
                )
            ).not.toBeNull()
        }
    })
})

describe('UDP route rules', () => {
    const matcher = {
        pathPrefix: null,
        methods: [] as string[],
        headers: {} as Record<string, string>,
    }

    it('accepts a UDP route with no HTTP matcher and no TLS', async () => {
        await expect(
            Effect.runPromise(
                assertUdpRoute({
                    protocol: 'udp',
                    matcher,
                    chains: [],
                    tls: 'none',
                })
            )
        ).resolves.toBeUndefined()
    })

    it('accepts an HTTP route with a matcher', async () => {
        await expect(
            Effect.runPromise(
                assertUdpRoute({
                    protocol: 'http',
                    matcher: { ...matcher, pathPrefix: '/api' },
                    chains: ['chain-web'],
                    tls: 'edge',
                })
            )
        ).resolves.toBeUndefined()
    })

    it('refuses a pathPrefix, methods, headers, chains or TLS on a UDP route', async () => {
        expect(
            await failure(
                assertUdpRoute({
                    protocol: 'udp',
                    matcher: {
                        pathPrefix: '/dns',
                        methods: ['GET'],
                        headers: { 'X-Tenant': 'acme' },
                    },
                    chains: ['chain-web'],
                    tls: 'inherit',
                })
            )
        ).not.toBeNull()
    })
})
