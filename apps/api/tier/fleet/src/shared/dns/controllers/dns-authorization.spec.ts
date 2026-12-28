import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { CloudflareController } from '../../../modules/providers/dns/cloudflare/controllers/cloudflare.controller'

import { DnsProvidersController } from './dns-providers.controller'

// The session is already resolved at the BFF boundary; only the role gate is under test.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        return {
            ...actual,
            requireAuth: () => os.$context().middleware(({ next }) => next()),
        }
    }
)

/**
 * The access middleware needs the resolved actor and a policy; `off` is the production default today, so the
 * declaration records the decision without deciding it and the interim role gate stays the enforcement under test.
 */
const asRole = (role: string) => ({
    ...effectContext(
        Context.make(AccessPolicy, {
            store: {
                capabilities: () =>
                    Effect.succeed({ permissions: [], sources: [] }),
            },
            mode: 'off' as const,
        }).pipe(Context.add(CurrentActor, Actor.user('u1', role)))
    ),
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role },
    },
})

const call = (implementation: unknown, input: unknown, role: string) =>
    callProcedure(implementation, input, asRole(role))

/** No resolved session: the role gate is the last middleware, so it refuses before any provider is touched. */
const anonymous = {
    ...effectContext(
        Context.make(AccessPolicy, {
            store: {
                capabilities: () =>
                    Effect.succeed({ permissions: [], sources: [] }),
            },
            mode: 'off' as const,
        }).pipe(Context.add(CurrentActor, Actor.user('anon', 'viewer')))
    ),
}

const callAnonymous = (implementation: unknown, input: unknown) =>
    callProcedure(implementation, input, anonymous)

const cloudflare = new CloudflareController()
const providers = new DnsProvidersController()

/** Every DNS/provider/tunnel procedure, with an input the contract accepts. */
const cloudflareCalls: [string, () => unknown, unknown][] = [
    [
        'listZones',
        () => cloudflare.listZones(),
        { params: { providerId: 'p1' } },
    ],
    [
        'listRecords',
        () => cloudflare.listRecords(),
        { params: { providerId: 'p1', zoneId: 'z1' } },
    ],
    [
        'checkRecord',
        () => cloudflare.checkRecord(),
        {
            params: { providerId: 'p1', zoneId: 'z1' },
            query: { recordName: 'a.example.com' },
        },
    ],
    [
        'createRecord',
        () => cloudflare.createRecord(),
        {
            params: { providerId: 'p1', zoneId: 'z1' },
            body: { type: 'TXT', name: 'a', content: 'b' },
        },
    ],
    [
        'updateRecord',
        () => cloudflare.updateRecord(),
        {
            params: { providerId: 'p1', zoneId: 'z1', id: 'r1' },
            body: { type: 'TXT', name: 'a', content: 'b' },
        },
    ],
    [
        'deleteRecord',
        () => cloudflare.deleteRecord(),
        { params: { providerId: 'p1', zoneId: 'z1', id: 'r1' } },
    ],
    [
        'listTunnels',
        () => cloudflare.listTunnels(),
        { params: { providerId: 'p1' } },
    ],
    [
        'getTunnel',
        () => cloudflare.getTunnel(),
        { params: { providerId: 'p1', id: 't1' } },
    ],
    [
        'createTunnel',
        () => cloudflare.createTunnel(),
        { params: { providerId: 'p1' }, body: { name: 'stack' } },
    ],
    [
        'deleteTunnel',
        () => cloudflare.deleteTunnel(),
        { params: { providerId: 'p1', id: 't1' } },
    ],
    [
        'getTunnelToken',
        () => cloudflare.getTunnelToken(),
        { params: { providerId: 'p1', id: 't1' } },
    ],
]

const providerCalls: [string, () => unknown, unknown][] = [
    ['list', () => providers.list(), {}],
    ['checkState', () => providers.checkState(), { params: { id: 'a1' } }],
    [
        'create',
        () => providers.create(),
        { name: 'cf', providerType: 'cloudflare', apiToken: 't' },
    ],
    [
        'update',
        () => providers.update(),
        { params: { id: 'a1' }, body: { name: 'cf2' } },
    ],
    ['delete', () => providers.delete(), { params: { id: 'a1' } }],
]

describe('DNS provider authorization', () => {
    it.each(cloudflareCalls)(
        'refuses %s to a viewer (403)',
        async (_name, build, input) => {
            await expect(call(build(), input, 'viewer')).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it.each(cloudflareCalls)(
        'refuses %s to a developer (403)',
        async (_name, build, input) => {
            await expect(
                call(build(), input, 'developer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )

    it.each(providerCalls)(
        'refuses provider-account %s to a viewer (403)',
        async (_name, build, input) => {
            await expect(call(build(), input, 'viewer')).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it.each(providerCalls)(
        'refuses provider-account %s to a developer (403)',
        async (_name, build, input) => {
            await expect(
                call(build(), input, 'developer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )

    // A tunnel token, a zone edit and a provider account are all refused before authentication too.
    it.each([...cloudflareCalls, ...providerCalls])(
        'refuses %s anonymously (401)',
        async (_name, build, input) => {
            await expect(callAnonymous(build(), input)).rejects.toMatchObject({
                code: 'UNAUTHORIZED',
            })
        }
    )
})
