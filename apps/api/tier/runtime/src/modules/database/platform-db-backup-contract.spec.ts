import { describe, expect, it } from 'vitest'

import { platformDbBackupContract } from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The platform-backup procedures are their own router (the deployment router is
 * at the declaration-serialization limit), so their paths are pinned here: a
 * typo in one segment would otherwise only show up as a 404 from the console.
 */
const routes = collectContractRoutes(platformDbBackupContract)

describe('platform database backup contract mapping', () => {
    it('serves list, create, download, restore and delete under /backups with a UUID id', () => {
        expect(routes.map(routeKey).sort()).toEqual(
            [
                'GET /backups',
                'POST /backups',
                'GET /backups/{}/download',
                'POST /backups/{}/restore',
                'POST /backups/{}/copy',
                'POST /backups/{}/drill',
                'DELETE /backups/{}',
            ].sort()
        )
    })
})
