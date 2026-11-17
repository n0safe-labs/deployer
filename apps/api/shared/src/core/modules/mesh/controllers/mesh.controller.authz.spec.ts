import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { MeshController } from './mesh.controller'

/**
 * The mesh control plane declares its access in the controller (`AUTHZ-012`, `SEC-064`): the contract carries none.
 *
 * `ping` is the one deliberate public route — a node with no credentials must be able to check a peer is reachable
 * before it has any — and it says so instead of merely lacking a check.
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

    it('defers exactly the procedure whose body is optional', () => {
        expect(audit.deferred).toEqual(['mesh.getNodeConfig'])
    })
})
