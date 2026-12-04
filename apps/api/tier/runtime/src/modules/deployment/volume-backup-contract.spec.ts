import { describe, expect, it } from 'vitest'

import { serviceVolumeContract } from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The volume-backup procedures are their own router (the deployment router is at
 * the declaration-serialization limit), so their paths are pinned here: a typo in
 * one segment would otherwise only show up as a 404 from the dashboard.
 */
const routes = collectContractRoutes(serviceVolumeContract)

describe('service volume contract mapping', () => {
    it('serves every operation under the deployment prefix with a service and backup id', () => {
        expect(routes.map(routeKey).sort()).toEqual(
            [
                'GET /deployments/{}/volumes',
                'GET /deployments/{}/volumes/backups',
                'GET /deployments/{}/volumes/backups/{}/download',
                'POST /deployments/{}/volumes/backups',
                'POST /deployments/{}/volumes/backups/{}/restore',
                'POST /deployments/{}/volumes/backups/{}/copy',
                'POST /deployments/{}/volumes/backups/{}/drill',
                'DELETE /deployments/{}/volumes/backups/{}',
            ].sort()
        )
    })
})
