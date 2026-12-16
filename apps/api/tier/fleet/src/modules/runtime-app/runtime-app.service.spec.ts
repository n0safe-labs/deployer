import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    FleetRuntimeAppRepository,
    type FleetRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import {
    FleetRuntimeAppService,
    RuntimeAppNotFoundError,
    RuntimeAppUnavailableError,
} from './runtime-app.service'

const NOW = 1_800_000_000
const ENV_ID = '00000000-0000-4000-8000-000000000002'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'fleet',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['identity'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: NOW,
    exp: NOW + 60,
}

const service = new FleetRuntimeAppService.live()

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<E> {
    const exit = await Effect.runPromiseExit(effect)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) return Cause.squash(exit.cause) as E
    throw new Error('unreachable')
}

describe('FleetRuntimeAppService', () => {
    it('context echoes the verified workload claims', async () => {
        const result = await Effect.runPromise(service.context(claims))
        expect(result).toEqual({
            service: 'fleet',
            audience: 'fleet',
            organizationId: 'org_1',
            projectId: 'prj_1',
            environmentId: ENV_ID,
            environment: 'production',
            deploymentId: 'dep_1',
            serviceId: 'svc_1',
            workloadId: 'wl_1',
            scopes: ['identity'],
            requestId: 'req_1',
            traceparent: null,
        })
        expect(result.scopes).not.toBe(claims.scopes)
    })

    it('binds the node row to the workload claims', async () => {
        const repository: FleetRuntimeAppRepositoryShape = {
            node: vi.fn(() =>
                Promise.resolve({
                    id: '22222222-2222-4222-8222-222222222222',
                    nodeId: 'node_a',
                })
            ),
        }
        const result = await Effect.runPromise(
            service
                .node(claims)
                .pipe(
                    Effect.provideService(FleetRuntimeAppRepository, repository)
                )
        )
        expect(result).toEqual({
            nodeId: '22222222-2222-4222-8222-222222222222',
            organizationId: 'org_1',
            projectId: 'prj_1',
            deploymentId: 'dep_1',
            node: 'node_a',
        })
        expect(repository.node).toHaveBeenCalledWith(claims)
    })

    it('fails NOT_FOUND when the node row is missing', async () => {
        const failure = await failureOf(
            service.node(claims).pipe(
                Effect.provideService(FleetRuntimeAppRepository, {
                    node: () => Promise.resolve(null),
                })
            )
        )
        expect(failure).toBeInstanceOf(RuntimeAppNotFoundError)
        if (failure instanceof RuntimeAppNotFoundError) {
            expect(failure.code).toBe('NOT_FOUND')
            expect(failure.reason).toBe('node_not_found')
        }
    })

    it('fails UNAVAILABLE when the repository throws', async () => {
        const failure = await failureOf(
            service.node(claims).pipe(
                Effect.provideService(FleetRuntimeAppRepository, {
                    node: () => Promise.reject(new Error('db down')),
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
