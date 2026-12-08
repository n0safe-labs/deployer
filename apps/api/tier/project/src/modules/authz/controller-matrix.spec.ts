import { describe, expect, it } from 'vitest'

import {
    authorizationMatrix,
    controllerDeclarations,
    deferredPaths,
    matrixViolations,
} from '@deployer/nest-effect'

import { ProjectDomainController } from '@/modules/domain/controllers/project-domain.controller'
import { ServiceDomainController } from '@/modules/domain/controllers/service-domain.controller'
import { ProjectController } from '@/modules/project/controllers/project.controller'
import { ProjectTransferController } from '@/modules/project-transfer/project-transfer.controller'
import { ServiceController } from '@/modules/service/controllers/service.controller'

/**
 * The project controller authorization matrix (`SEC-038`).
 *
 * Every mutating declaration must refuse `viewer` and `user`. The decision is the real `decide` with the real catalog
 * capabilities, so a role edit that opens a write fails here.
 *
 * Project's controllers legitimately use `accessDeferred` where the scope is only known after a load (the list, the
 * transfer); those are listed as a SNAPSHOT rather than skipped, because a deferred route is where the boundary check —
 * not this matrix — is the guard, and a new one must be reviewed. None of them is a mutating route, which is asserted.
 */
const CONTROLLERS: readonly [object, string][] = [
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

    it('has mutating rows for project and service, so the matrix is not empty by accident', () => {
        expect(
            rows.filter((row) => row.path.startsWith('project.')).length
        ).toBeGreaterThan(3)
        expect(
            rows.filter((row) => row.path.startsWith('service.')).length
        ).toBeGreaterThan(3)
    })

    it('lists the deferred declarations instead of dropping them', () => {
        // A snapshot: adding a deferred route is a review, and a deferred route must not be mutating (its decision is
        // made in the handler against loaded data).
        const deferred = deferredPaths(declarations)
        expect(deferred.length).toBeGreaterThan(0)
        expect(
            deferred.filter((path) => rows.some((row) => row.path === path))
        ).toEqual([])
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
