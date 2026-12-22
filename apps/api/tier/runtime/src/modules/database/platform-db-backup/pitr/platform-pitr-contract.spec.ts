import { describe, expect, it } from 'vitest'

import { platformPitrContract } from '@deployer/runtime-contracts/modules/platform-db-pitr'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The platform PITR procedures are a standalone router (separate from the
 * managed-database PITR router and platform backups), so their paths are pinned
 * here: a typo in a segment would otherwise only show up as a 404.
 */
const routes = collectContractRoutes(platformPitrContract)

describe('platform database PITR contract mapping', () => {
    it('pins the status, policy, ledger, plan, verify, cutover, history and audit routes', () => {
        expect(routes.map(routeKey).sort()).toEqual(
            [
                'GET /platform-db/pitr',
                'POST /platform-db/pitr/config',
                'GET /platform-db/pitr/base-backups',
                'GET /platform-db/pitr/wal',
                'GET /platform-db/pitr/retention-plan',
                'POST /platform-db/pitr/restore/plan',
                'POST /platform-db/pitr/restore-points/{}/verify',
                'POST /platform-db/pitr/restore-points/{}/cutover',
                'GET /platform-db/pitr/restore-points',
                'GET /platform-db/pitr/events',
            ].sort()
        )
    })
})
