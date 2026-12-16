import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    ProjectRuntimeAppRepository,
    type ProjectRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import {
    ProjectRuntimeAppService,
    RuntimeAppNotFoundError,
    RuntimeAppUnavailableError,
} from './runtime-app.service'

const NOW = 1_800_000_000
const ENV_ID = '00000000-0000-4000-8000-000000000002'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'project',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['identity', 'config.read'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: NOW,
    exp: NOW + 60,
}

const service = new ProjectRuntimeAppService.live()

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<E> {
    const exit = await Effect.runPromiseExit(effect)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) return Cause.squash(exit.cause) as E
    throw new Error('unreachable')
}

describe('ProjectRuntimeAppService', () => {
    it('context echoes the verified workload claims', async () => {
        const result = await Effect.runPromise(service.context(claims))
        expect(result).toEqual({
            service: 'project',
            audience: 'project',
            organizationId: 'org_1',
            projectId: 'prj_1',
            environmentId: ENV_ID,
            environment: 'production',
            deploymentId: 'dep_1',
            serviceId: 'svc_1',
            workloadId: 'wl_1',
            scopes: ['identity', 'config.read'],
            requestId: 'req_1',
            traceparent: null,
        })
        expect(result.scopes).not.toBe(claims.scopes)
    })

    it('returns the environment row verified against the workload claims', async () => {
        const repository: ProjectRuntimeAppRepositoryShape = {
            environment: vi.fn(() =>
                Promise.resolve({
                    id: ENV_ID,
                    organizationId: 'org_1',
                    projectId: 'prj_1',
                    name: 'Production',
                    slug: 'production',
                })
            ),
        }
        const effect = service
            .environment(claims)
            .pipe(
                Effect.provideService(ProjectRuntimeAppRepository, repository)
            )
        const result = await Effect.runPromise(effect)
        expect(result).toEqual({
            organizationId: 'org_1',
            projectId: 'prj_1',
            environmentId: ENV_ID,
            name: 'Production',
            slug: 'production',
        })
        expect(repository.environment).toHaveBeenCalledWith(claims)
    })

    it('fails NOT_FOUND when the environment is missing or cross-tenant', async () => {
        const failure = await failureOf(
            service.environment(claims).pipe(
                Effect.provideService(ProjectRuntimeAppRepository, {
                    environment: () => Promise.resolve(null),
                })
            )
        )
        expect(failure).toBeInstanceOf(RuntimeAppNotFoundError)
        if (failure instanceof RuntimeAppNotFoundError) {
            expect(failure.code).toBe('NOT_FOUND')
            expect(failure.reason).toBe('environment_not_found')
        }
    })

    it('fails UNAVAILABLE when the repository throws', async () => {
        const failure = await failureOf(
            service.environment(claims).pipe(
                Effect.provideService(ProjectRuntimeAppRepository, {
                    environment: () => Promise.reject(new Error('db down')),
                })
            )
        )
        expect(failure).toBeInstanceOf(RuntimeAppUnavailableError)
        if (failure instanceof RuntimeAppUnavailableError) {
            expect(failure.code).toBe('UNAVAILABLE')
            expect(failure.reason).toBe('domain_unavailable')
        }
    })
})
