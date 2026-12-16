import { describe, expect, it } from 'vitest'

import { databaseContract } from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * PITR procedures are part of the database router, so their paths must be
 * pinned: a typo in a segment would only show up as a 404 from the console.
 */
const routes = collectContractRoutes(databaseContract)
const pitrRoutes = routes
    .filter((route) => route.path.includes('/pitr'))
    .map(routeKey)
    .sort()

describe('database PITR contract mapping', () => {
    it('serves status, enable/disable, base backup, plan, restore and WAL under /databases/{}/pitr', () => {
        expect(pitrRoutes).toEqual(
            [
                'GET /databases/{}/pitr',
                'GET /databases/{}/pitr/wal',
                'POST /databases/{}/pitr/base',
                'POST /databases/{}/pitr/disable',
                'POST /databases/{}/pitr/enable',
                'POST /databases/{}/pitr/restore',
                'POST /databases/{}/pitr/restore/plan',
                'GET /databases/{}/pitr/restores',
                'POST /databases/{}/pitr/rollback',
            ].sort()
        )
    })
})
