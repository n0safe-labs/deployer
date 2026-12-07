import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { DockerSwarmDataController } from './docker-swarm-data.controller'
import { DockerController } from './docker.controller'

/**
 * Every docker procedure declares what it requires (`SEC-003`, `CLUSTER-001`).
 *
 * The audit reads the controller's middleware chain, so it fails when a route is added without a declaration — the exact
 * regression that left the read surface and the exec/files mutations on `requireAuth()` alone.
 */
const audit = auditController(new DockerController(), 'docker')
const swarmDataAudit = auditController(
    new DockerSwarmDataController(),
    'docker-swarm-data'
)

describe('docker authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        expect(audit.undeclared).toEqual([])
        expect(swarmDataAudit.undeclared).toEqual([])
    })

    it('keeps the converted surface whole: a dropped method fails here first', () => {
        expect(audit.declared).toHaveLength(42)
        expect(swarmDataAudit.declared).toHaveLength(6)
    })

    it('gates every route; nothing is public', () => {
        expect(audit.publicSurface).toEqual([])
        expect(swarmDataAudit.publicSurface).toEqual([])
    })
})
