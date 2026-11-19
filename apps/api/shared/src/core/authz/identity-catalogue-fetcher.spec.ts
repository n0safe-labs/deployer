import { describe, expect, it } from 'vitest'

import { verifySystemActorClaim } from '../modules/auth/system-actor/system-actor'

import { identityCatalogueFetcher } from './identity-catalogue-fetcher'

const catalogue = {
    epoch: 4,
    roles: [{ name: 'admin', permissions: ['user:read'] }],
}

/** A service client whose `snapshot` records the token it was built with. */
function fakeClients() {
    const seen: { name: string; token: string }[] = []
    const clients = {
        systemActorClientFor: (name: string, _contract: unknown, token: string) => {
            seen.push({ name, token })
            return { snapshot: () => Promise.resolve(catalogue) }
        },
    }
    return { clients: clients as never, seen }
}

describe('identityCatalogueFetcher', () => {
    it('asks identity with a claim addressed to identity, signed by the platform secret', async () => {
        const { clients, seen } = fakeClients()
        const fetcher = identityCatalogueFetcher({
            clients,
            secret: () => Promise.resolve('s3cret'),
            source: 'svc-runtime',
        })

        await expect(fetcher()).resolves.toEqual(catalogue)

        expect(seen).toHaveLength(1)
        expect(seen[0]!.name).toBe('identity')
        const claim = verifySystemActorClaim(seen[0]!.token, 's3cret', 'identity')
        expect(claim).not.toBeNull()
        expect(claim?.source).toBe('svc-runtime')
    })

    it('signs a claim that another audience or another secret cannot use', async () => {
        const { clients, seen } = fakeClients()
        await identityCatalogueFetcher({
            clients,
            secret: () => Promise.resolve('s3cret'),
            source: 'svc-fleet',
        })()

        expect(
            verifySystemActorClaim(seen[0]!.token, 's3cret', 'runtime')
        ).toBeNull()
        expect(
            verifySystemActorClaim(seen[0]!.token, 'other', 'identity')
        ).toBeNull()
    })

    it('mints a fresh claim on every call (a claim is never cached)', async () => {
        const { clients, seen } = fakeClients()
        let tick = 0
        const fetcher = identityCatalogueFetcher({
            clients,
            secret: () => Promise.resolve('s3cret'),
            source: 'svc-project',
            now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, (tick += 10))),
        })

        await fetcher()
        await fetcher()

        expect(seen).toHaveLength(2)
        expect(seen[0]!.token).not.toBe(seen[1]!.token)
    })

    it('fails, instead of answering empty, when the platform secret is not configured', async () => {
        const { clients, seen } = fakeClients()
        const fetcher = identityCatalogueFetcher({
            clients,
            secret: () => Promise.resolve(null),
            source: 'svc-health',
        })

        await expect(fetcher()).rejects.toThrow(/platform secret is not configured/)
        expect(seen).toHaveLength(0)
    })
})
