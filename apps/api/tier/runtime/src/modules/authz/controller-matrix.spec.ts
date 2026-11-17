import { describe, expect, it } from 'vitest'

import {
    authorizationMatrix,
    controllerDeclarations,
    matrixViolations,
} from '@deployer/nest-effect'

import { DeploymentController } from '@/modules/deployment/controllers/deployment.controller'
import { DockerController } from '@/modules/docker/controllers/docker.controller'

/**
 * The runtime controller authorization matrix (`SEC-038`).
 *
 * Deploying and touching a container are the two writes that reach the host; every mutating declaration here must refuse
 * `viewer` and `user`, decided by the real `decide` over the real catalog. `container:exec` is a reveal-risk capability —
 * the highest tier there is — so the baseline roles must not hold it either.
 */
const CONTROLLERS: readonly [object, string][] = [
    [new DeploymentController(), 'deployment'],
    [new DockerController(), 'docker'],
]

const declarations = CONTROLLERS.flatMap(([instance, prefix]) =>
    controllerDeclarations(instance, prefix)
)

describe('runtime authorization matrix (SEC-038)', () => {
    it('finds declarations to check', () => {
        expect(declarations.length).toBeGreaterThan(60)
    })

    it('refuses viewer and user on every mutating declaration', () => {
        expect(matrixViolations(authorizationMatrix(declarations))).toEqual([])
    })

    it('gates container exec and image writes with their own capability', () => {
        const docker = authorizationMatrix(declarations)
            .filter((row) => row.path.startsWith('docker.'))
            .flatMap((row) => row.permissions)
        expect(docker).toContain('container:exec')
        expect(docker).toContain('container:files:write')
    })

    it('the guard fails a fixture that lets a viewer run a shell, instead of passing everything', () => {
        expect(
            matrixViolations([
                {
                    path: 'docker.exec',
                    permissions: ['container:exec'],
                    reachableBy: ['viewer'],
                },
            ])
        ).toEqual(['docker.exec is reachable by viewer via container:exec'])
    })
})
