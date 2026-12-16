import { describe, expect, it } from 'vitest'

import { databaseContract } from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The HA procedures are part of the database router. Pin their paths so a
 * typo in a segment cannot ship as a 404 from the console.
 */
const routes = collectContractRoutes(databaseContract)
const haRoutes = routes
    .filter((route) => route.path.includes('/ha'))
    .map(routeKey)
    .sort()

describe('database HA contract mapping', () => {
    it('serves status, enable, disable and failover under /databases/{}/ha', () => {
        expect(haRoutes).toEqual(
            [
                'GET /databases/{}/ha',
                'POST /databases/{}/ha/disable',
                'POST /databases/{}/ha/enable',
                'POST /databases/{}/ha/failover',
                'POST /databases/{}/ha/update',
            ].sort()
        )
    })
})
