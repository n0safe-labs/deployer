import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DeploymentDevSessionServiceResolver,
    type DevSessionDeploymentLookup,
} from './dev-sessions.resolver'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

function makeLookup(
    overrides: Partial<DevSessionDeploymentLookup> = {}
): DevSessionDeploymentLookup {
    return {
        getServiceProjectId: vi.fn(() => Promise.resolve('project-1')),
        findLatestSuccessfulDeploymentForServiceEnvironment: vi.fn(() =>
            Promise.resolve({ containerImage: 'ghcr.io/acme/api:v1' })
        ),
        ...overrides,
    }
}

describe('DeploymentDevSessionServiceResolver', () => {
    it('resolves projectId and the latest successful production image, stripping any digest', async () => {
        const lookup = makeLookup({
            findLatestSuccessfulDeploymentForServiceEnvironment: vi.fn(() =>
                Promise.resolve({
                    containerImage: `ghcr.io/acme/api:v1@sha256:${'a'.repeat(64)}`,
                })
            ),
        })
        const resolver = new DeploymentDevSessionServiceResolver(lookup)

        const resolved = await Effect.runPromise(
            resolver.resolveService(SERVICE_ID)
        )

        expect(resolved).toEqual({
            projectId: 'project-1',
            baseImageTag: 'ghcr.io/acme/api:v1',
        })
        expect(lookup.getServiceProjectId).toHaveBeenCalledWith(SERVICE_ID)
        expect(
            lookup.findLatestSuccessfulDeploymentForServiceEnvironment
        ).toHaveBeenCalledWith(SERVICE_ID, 'production')
    })

    it('resolves null for an unknown service and never asks for an image', async () => {
        const lookup = makeLookup({
            getServiceProjectId: vi.fn(() => Promise.resolve(null)),
        })
        const resolver = new DeploymentDevSessionServiceResolver(lookup)

        const resolved = await Effect.runPromise(
            resolver.resolveService(SERVICE_ID)
        )

        expect(resolved).toBeNull()
        expect(
            lookup.findLatestSuccessfulDeploymentForServiceEnvironment
        ).not.toHaveBeenCalled()
    })

    it('answers a null base image when the service has no successful production image yet', async () => {
        for (const deployment of [
            null,
            { containerImage: null },
            { containerImage: '' },
        ] as const) {
            const lookup = makeLookup({
                findLatestSuccessfulDeploymentForServiceEnvironment: vi.fn(() =>
                    Promise.resolve(deployment)
                ),
            })
            const resolver = new DeploymentDevSessionServiceResolver(lookup)

            const resolved = await Effect.runPromise(
                resolver.resolveService(SERVICE_ID)
            )

            expect(resolved).toEqual({
                projectId: 'project-1',
                baseImageTag: null,
            })
        }
    })

    it('propagates a lookup failure instead of inventing a project or image', async () => {
        const failure = new Error('database unreachable')
        const lookup = makeLookup({
            getServiceProjectId: vi.fn(() => Promise.reject(failure)),
        })
        const resolver = new DeploymentDevSessionServiceResolver(lookup)

        const exit = await Effect.runPromise(
            Effect.exit(resolver.resolveService(SERVICE_ID))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBe(failure)
        }
    })
})
