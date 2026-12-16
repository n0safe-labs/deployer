import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { DockerNetworksController } from './docker-networks.controller'

/** Every docker network mutation must declare its access and platform-role gate (`SEC-003`). */
const audit = auditController(new DockerNetworksController(), 'docker-networks')

describe('docker networks controller authz declarations', () => {
    it('declares access on every network mutation', () => {
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toHaveLength(4)
    })

    it('gates every network mutation; nothing is public', () => {
        expect(audit.publicSurface).toEqual([])
    })
})
