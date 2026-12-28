import { describe, expect, it } from 'vitest'

import {
    authorizationMatrix,
    controllerDeclarations,
    deferredPaths,
    matrixViolations,
} from '@deployer/nest-effect'

import { ConfigRepoController } from '@/modules/config-repo/controllers/config-repo.controller'
import { ProjectDomainController } from '@/modules/domain/controllers/project-domain.controller'
import { ServiceDomainController } from '@/modules/domain/controllers/service-domain.controller'
import { ProjectController } from '@/modules/project/controllers/project.controller'
import { ProjectTransferController } from '@/modules/project-transfer/project-transfer.controller'
import { ServiceController } from '@/modules/service/controllers/service.controller'

/**
 * The project controller authorization matrix (`SEC-038`).
 *
 * Every mutating declaration must refuse `viewer` and `user`. The decision is the real `decide` with the real catalog
 * capabilities, so a role edit that opens a write fails here. Project's controllers no longer use `accessDeferred`;
 * caller-scoped routes declare `accessSelf` and keep their service-side read checks, while config-repo writes declare
 * `settings:manage`. The deferred snapshot is therefore asserted empty so a new deferred route still needs review.
 */
const CONTROLLERS: readonly [object, string][] = [
    [new ConfigRepoController(), 'configRepo'],
    [new ProjectController(), 'project'],
    [new ProjectTransferController(), 'projectTransfer'],
    [new ServiceController(), 'service'],
    [new ProjectDomainController(), 'projectDomain'],
    [new ServiceDomainController(), 'serviceDomain'],
]

const declarations = CONTROLLERS.flatMap(([instance, prefix]) =>
    controllerDeclarations(instance, prefix)
)

const rows = authorizationMatrix(declarations)

describe('project authorization matrix (SEC-038)', () => {
    it('finds declarations to check', () => {
        expect(declarations.length).toBeGreaterThan(20)
    })

    it('refuses viewer and user on every mutating declaration', () => {
        expect(matrixViolations(rows)).toEqual([])
    })

    it('has mutating rows for project, service and config repo, so the matrix is not empty by accident', () => {
        expect(
            rows.filter((row) => row.path.startsWith('project.')).length
        ).toBeGreaterThan(3)
        expect(
            rows.filter((row) => row.path.startsWith('service.')).length
        ).toBeGreaterThan(3)
        expect(
            rows.filter((row) => row.path.startsWith('configRepo.')).length
        ).toBeGreaterThan(0)
    })

    it('lists no deferred declarations', () => {
        // A snapshot: adding a deferred route is a review, and a deferred route must not be mutating (its decision is
        // made in the handler against loaded data). The converted surface is self-checked instead.
        expect(deferredPaths(declarations)).toEqual([])
    })

    it('the guard fails a fixture that lets a viewer mutate, instead of passing everything', () => {
        expect(
            matrixViolations([
                {
                    path: 'service.delete',
                    permissions: ['service:delete'],
                    reachableBy: ['user'],
                },
            ])
        ).toEqual(['service.delete is reachable by user via service:delete'])
    })
})
