import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { Permission } from '@deployer/auth/authz'
import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { MeshController } from './mesh.controller'

/**
 * The mesh control plane declares its access in the controller (`AUTHZ-012`, `SEC-064`): the contract carries none.
 *
 * `ping` is the one deliberate public route — a node with no credentials must be able to check a peer is reachable
 * before it has any — and it says so instead of merely lacking a check.
 *
 * `NET-098` adds the request-level half: a declaration proves a decision is written, these cases prove the caller
 * experiences it. The mutating routes and the handler-deferred `getNodeConfig` run under `enforce` with an empty store,
 * so an outsider is refused by the declaration instead of by a missing service.
 */
describe('shared mesh authz declarations', () => {
    const audit = auditController(new MeshController(), 'mesh')

    it('declares access on every procedure it mounts', () => {
        expect(audit.undeclared).toEqual([])
    })

    it('keeps exactly the public route the comment promises', () => {
        expect(audit.publicSurface).toEqual([
            {
                path: 'mesh.ping',
                reason: 'a node that has no credentials yet must be able to check a peer is reachable',
            },
        ])
    })

    it('declares all eight procedures', () => {
        expect(audit.declared).toHaveLength(8)
    })

    it('declares access on the optional-body procedure instead of deferring it', () => {
        expect(audit.deferred).toEqual([])
    })
})

const STREAM_ID = '11111111-1111-4111-8111-111111111111'

const controller = new MeshController()

const authedRoutes = [
    ['getNodeMetrics', () => controller.getNodeMetrics(), {}],
    ['listEventStreams', () => controller.listEventStreams(), { query: {} }],
    [
        'findEventStreamById',
        () => controller.findEventStreamById(),
        { params: { id: STREAM_ID } },
    ],
    [
        'subscribeEventStream',
        () => controller.subscribeEventStream(),
        { params: { id: STREAM_ID }, query: {} },
    ],
    ['getNodeConfig', () => controller.getNodeConfig(), {}],
    ['updateNodeConfig', () => controller.updateNodeConfig(), {}],
    [
        'testNodeConfigDb',
        () => controller.testNodeConfigDb(),
        { databaseUrl: 'postgres://user:pass@localhost:5432/deployer' },
    ],
] as const

const storeOf = (permissions: readonly Permission[]) => ({
    capabilities: () => Effect.succeed({ permissions, sources: [] }),
})

const asRole = (role: string, permissions: readonly Permission[]) => ({
    ...effectContext(
        Context.make(AccessPolicy, {
            store: storeOf(permissions),
            mode: 'enforce' as const,
        })
    ),
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role },
    },
})

describe('shared mesh request authorization (NET-098)', () => {
    it('covers every authed procedure the controller mounts', () => {
        const declaration = auditController(controller, 'mesh')
        const publicPaths = new Set(
            declaration.publicSurface.map((entry) => entry.path)
        )
        expect(authedRoutes.map(([name]) => `mesh.${name}`).sort()).toEqual(
            declaration.declared.filter((name) => !publicPaths.has(name)).sort()
        )
    })

    it.each(authedRoutes)(
        'refuses %s to an anonymous caller (401)',
        async (_name, build, input) => {
            await expect(
                callProcedure(build(), input, {})
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    )

    it.each(authedRoutes)(
        'refuses %s to an outsider with no grant (403)',
        async (_name, build, input) => {
            await expect(
                callProcedure(build(), input, asRole('user', []))
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )

    it.each([
        ['updateNodeConfig', () => controller.updateNodeConfig(), {}],
        [
            'testNodeConfigDb',
            () => controller.testNodeConfigDb(),
            { databaseUrl: 'postgres://user:pass@localhost:5432/deployer' },
        ],
    ] as const)(
        'refuses the mutation %s to a viewer that may read the mesh (403)',
        async (_name, build, input) => {
            await expect(
                callProcedure(build(), input, asRole('viewer', ['mesh:read']))
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )
})
