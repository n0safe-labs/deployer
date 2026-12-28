import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { ReachabilityController } from './reachability.controller'

/**
 * Request-level negative matrix for the reachability surface (`NET-098`).
 *
 * The declaration audits prove a decision is written; this proves the caller actually experiences it. Every route is
 * listed once, so adding one without a case fails the completeness check below instead of shipping untested.
 *
 * `off` is the production default: the declaration records the decision and the interim role gate is what refuses, so
 * the role gate is what these cases assert. Reads are open to any signed-in caller by design; their negative case is
 * the anonymous one.
 */
const store = {
    capabilities: () => Effect.succeed({ permissions: [], sources: [] }),
}
const policy = { store, mode: 'off' as const }

const asRole = (role: string) => ({
    ...effectContext(Context.make(AccessPolicy, policy)),
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role },
    },
})

const call = (implementation: unknown, input: unknown, role: string) =>
    callProcedure(implementation, input, asRole(role))

/** No session at all: `requireAuth` refuses before the declaration is reached. */
const callAnonymous = (implementation: unknown, input: unknown) =>
    callProcedure(implementation, input, {})

const controller = new ReachabilityController()

type Route = {
    readonly name: string
    /** Calls the controller factory, so the mounted procedure is the one the host mounts. */
    readonly build: () => unknown
    readonly input: unknown
    /** The interim role gate refuses a viewer/developer. Reads have none. */
    readonly gated: boolean
}

const routes: readonly Route[] = [
    {
        name: 'check',
        build: () => controller.check(),
        input: { url: 'https://example.com' },
        gated: true,
    },
    {
        name: 'getConfig',
        build: () => controller.getConfig(),
        input: {},
        gated: false,
    },
    {
        name: 'updateConfig',
        build: () => controller.updateConfig(),
        input: {
            params: { id: 'config' },
            body: { publicUrl: 'https://api.example.com' },
        },
        gated: true,
    },
    {
        name: 'checkDomain',
        build: () => controller.checkDomain(),
        input: { domain: 'example.com' },
        gated: true,
    },
    {
        name: 'getPublicIp',
        build: () => controller.getPublicIp(),
        input: {},
        gated: false,
    },
    {
        name: 'getNodeNetworkConfig',
        build: () => controller.getNodeNetworkConfig(),
        input: {},
        gated: false,
    },
    {
        name: 'listNodeNetworkConfigs',
        build: () => controller.listNodeNetworkConfigs(),
        input: {},
        gated: false,
    },
    {
        name: 'updateNodeNetworkConfig',
        build: () => controller.updateNodeNetworkConfig(),
        input: { nodeId: 'n1', publicAddress: '203.0.113.10' },
        gated: true,
    },
    {
        name: 'checkDomainGate',
        build: () => controller.checkDomainGate(),
        input: {},
        gated: false,
    },
    {
        name: 'listCertificates',
        build: () => controller.listCertificates(),
        input: {},
        gated: true,
    },
    {
        name: 'refreshCertificates',
        build: () => controller.refreshCertificates(),
        input: {},
        gated: true,
    },
    {
        name: 'getPublicAccessPoint',
        build: () => controller.getPublicAccessPoint(),
        input: {},
        gated: false,
    },
    {
        name: 'watchPublicAccessPoint',
        build: () => controller.watchPublicAccessPoint(),
        input: {},
        gated: false,
    },
    {
        name: 'getIngress',
        build: () => controller.getIngress(),
        input: {},
        gated: false,
    },
    {
        name: 'updateIngress',
        build: () => controller.updateIngress(),
        input: {},
        gated: true,
    },
    {
        name: 'teardownPublicEdge',
        build: () => controller.teardownPublicEdge(),
        input: {},
        gated: true,
    },
    {
        name: 'revokeMeshMember',
        build: () => controller.revokeMeshMember(),
        input: { memberId: 'm1', reason: 'retired node' },
        gated: true,
    },
]

describe('reachability request authorization (NET-098)', () => {
    it('covers every procedure the controller mounts', () => {
        const audit = auditController(controller, 'reachability')
        expect(audit.undeclared).toEqual([])
        expect(audit.publicSurface).toEqual([])
        expect(
            routes.map((route) => `reachability.${route.name}`).sort()
        ).toEqual([...audit.declared].sort())
    })

    it.each(routes)(
        'refuses $name to an anonymous caller (401)',
        async (route) => {
            await expect(
                callAnonymous(route.build(), route.input)
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    )

    const gated = routes.filter((route) => route.gated)
    it.each(gated)(
        'refuses the gated $name to a viewer (403)',
        async (route) => {
            await expect(
                call(route.build(), route.input, 'viewer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )

    it.each(gated)(
        'refuses the gated $name to a developer (403)',
        async (route) => {
            await expect(
                call(route.build(), route.input, 'developer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )
})
