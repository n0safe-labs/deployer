import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { MeshViewController } from './mesh-view.controller'

/**
 * Request-level matrix for the dashboard's mesh surface (`NET-098`).
 *
 * Reads are declared `mesh:read`: every signed-in caller may see the mesh, so their negative case is the anonymous one.
 * The join-token reveal is the only mutating route; it is exercised under `enforce` with a store that grants nothing,
 * which proves the declaration itself refuses a viewer/developer (the interim role gates elsewhere are not the guard
 * here). `describeAdmission` is deliberately public: a laptop that holds only an invite has no session yet.
 */
const controller = new MeshViewController()

const routes = [
    ['getLocalNode', () => controller.getLocalNode(), {}],
    ['listPeers', () => controller.listPeers(), {}],
    ['membershipSnapshot', () => controller.membershipSnapshot(), {}],
    ['streamTopology', () => controller.streamTopology(), {}],
    [
        'lookupResource',
        () => controller.lookupResource(),
        { service: 'traefik' },
    ],
    ['issueJoinToken', () => controller.issueJoinToken(), {}],
    ['listJoinTokens', () => controller.listJoinTokens(), {}],
    [
        'revokeJoinToken',
        () => controller.revokeJoinToken(),
        { params: { id: 't' } },
    ],
    ['overlayAdmission', () => controller.overlayAdmission(), {}],
    ['retryOverlayAdmission', () => controller.retryOverlayAdmission(), {}],
    ['issueAdmission', () => controller.issueAdmission(), {}],
    ['listAdmissions', () => controller.listAdmissions(), {}],
    ['revokeAdmission', () => controller.revokeAdmission(), { nodeId: 'n' }],
] as const

const emptyStore = {
    capabilities: () => Effect.succeed({ permissions: [], sources: [] }),
}

const asRole = (role: string) => ({
    ...effectContext(
        Context.make(AccessPolicy, {
            store: emptyStore,
            mode: 'enforce' as const,
        })
    ),
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role },
    },
})

const call = (implementation: unknown, input: unknown, role: string) =>
    callProcedure(implementation, input, asRole(role))

describe('mesh view request authorization (NET-098)', () => {
    it('declares access on every procedure and covers each one here', () => {
        const audit = auditController(controller, 'mesh')
        expect(audit.undeclared).toEqual([])
        // The one public route is the invite preview: a laptop with no session presents only its token.
        expect(audit.publicSurface.map((entry) => entry.path)).toEqual([
            'mesh.describeAdmission',
        ])
        expect(routes.map(([name]) => `mesh.${name}`).sort()).toEqual(
            audit.declared
                .filter((path) => path !== 'mesh.describeAdmission')
                .sort()
        )
    })

    it.each(routes)(
        'refuses %s to an anonymous caller (401)',
        async (_name, build, input) => {
            await expect(
                callProcedure(build(), input, {})
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    )

    it.each(['viewer', 'developer'])(
        'refuses the join-token reveal to a %s (403)',
        async (role) => {
            await expect(
                call(controller.issueJoinToken(), {}, role)
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )
})
