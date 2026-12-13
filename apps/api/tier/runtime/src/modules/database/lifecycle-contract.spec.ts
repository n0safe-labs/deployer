import { describe, expect, it } from 'vitest'

import { databaseContract } from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    normalizeRoutePath,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The C08 lifecycle procedures are part of the database router. Pin their
 * paths so a typo in a segment cannot ship as a 404 from the console, and pin
 * `delete` so the plan-token body is not quietly replaced by a bare DELETE.
 */
const routes = collectContractRoutes(databaseContract)

const isLifecycleRoute = (path: string): boolean =>
    // B05's PITR restore (`/databases/{}/pitr/restore`) also ends in
    // `/restore`, but it is a pre-existing PITR procedure, not a C08 lifecycle
    // action. The C08 restore is the direct child `/databases/{}/restore`;
    // the whole `/pitr/` subtree is excluded so the pin stays lifecycle-only.
    !path.includes('/pitr/') &&
    (path.endsWith('/resize') ||
        path.endsWith('/upgrade') ||
        path.endsWith('/rotate-credentials') ||
        path.endsWith('/restore') ||
        path.endsWith('/health') ||
        path.endsWith('/delete-plan') ||
        path.includes('/operations'))

const lifecycleRoutes = routes
    .filter((route) => isLifecycleRoute(route.path))
    .map(routeKey)
    .sort()

describe('database lifecycle contract mapping', () => {
    it('serves the ledger, health, actions and the delete plan under /databases/{}', () => {
        expect(lifecycleRoutes).toEqual(
            [
                'GET /databases/{}/operations',
                'GET /databases/{}/operations/{}',
                'GET /databases/{}/health',
                'POST /databases/{}/resize',
                'POST /databases/{}/upgrade',
                'POST /databases/{}/rotate-credentials',
                'POST /databases/{}/restore',
                'POST /databases/{}/delete-plan',
            ].sort()
        )
    })

    it('keeps DELETE /databases/{} as the confirmed delete', () => {
        // `route.path` is the raw template (`/databases/{id}`); the `{}` form
        // only exists after normalization, as `routeKey` applies it. Filtering
        // the raw path against `/databases/{}` matched nothing.
        const deletes = routes
            .filter(
                (route) =>
                    route.method === 'DELETE' &&
                    normalizeRoutePath(route.path) === '/databases/{}'
            )
            .map(routeKey)
        expect(deletes).toEqual(['DELETE /databases/{}'])
    })
})
