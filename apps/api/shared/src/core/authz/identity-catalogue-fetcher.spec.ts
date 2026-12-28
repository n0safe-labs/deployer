import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { verifySystemActorClaim } from '../modules/auth/system-actor/system-actor'

import {
    identityCatalogueFetcher,
    type IdentityCatalogueFetcherDeps,
} from './identity-catalogue-fetcher'

const catalogue = {
    epoch: 4,
    roles: [{ name: 'admin', permissions: ['user:read'] }],
}

/** A service client whose `snapshot` records the token it was built with. */
function fakeClients() {
    const seen: { name: string; token: string }[] = []
    const clients: IdentityCatalogueFetcherDeps['clients'] = {
        systemActorEffectFor: (name, _contract, token) => {
            seen.push({ name, token })
            // Narrow fake: the fetcher only calls `snapshot`, so the rest of the contract client is irrelevant here.
            return { snapshot: () => Effect.succeed(catalogue) } as never
        },
    }
    return { clients, seen }
}

describe('identityCatalogueFetcher', () => {
    it('asks identity with a claim addressed to identity, signed by the platform secret', async () => {
        const { clients, seen } = fakeClients()
        const fetcher = identityCatalogueFetcher({
            clients,
            secret: () => Effect.succeed('s3cret'),
            source: 'svc-runtime',
        })

        await expect(Effect.runPromise(fetcher())).resolves.toEqual(catalogue)

        expect(seen).toHaveLength(1)
        expect(seen[0]!.name).toBe('identity')
        const claim = verifySystemActorClaim(seen[0]!.token, 's3cret', 'identity')
        expect(claim).not.toBeNull()
        expect(claim?.source).toBe('svc-runtime')
    })

    it('signs a claim that another audience or another secret cannot use', async () => {
        const { clients, seen } = fakeClients()
        await Effect.runPromise(
            identityCatalogueFetcher({
                clients,
                secret: () => Effect.succeed('s3cret'),
                source: 'svc-fleet',
            })()
        )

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
            secret: () => Effect.succeed('s3cret'),
            source: 'svc-project',
            now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, (tick += 10))),
        })

        await Effect.runPromise(fetcher())
        await Effect.runPromise(fetcher())

        expect(seen).toHaveLength(2)
        expect(seen[0]!.token).not.toBe(seen[1]!.token)
    })

    it('fails, instead of answering empty, when the platform secret is not configured', async () => {
        for (const secret of [null, ''] as const) {
            const { clients, seen } = fakeClients()
            const fetcher = identityCatalogueFetcher({
                clients,
                secret: () => Effect.succeed(secret),
                source: 'svc-health',
            })

            const result = await Effect.runPromise(Effect.result(fetcher()))

            expect(result._tag).toBe('Failure')
            if (result._tag !== 'Failure') continue
            expect(result.failure).toBeInstanceOf(Error)
            expect(result.failure.message).toBe(
                'the platform secret is not configured, so identity cannot be asked for the role catalogue'
            )
            expect(seen).toHaveLength(0)
        }
    })
})
