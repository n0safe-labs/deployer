import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RuntimeDeployment } from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDeploymentMismatchError,
    RuntimeDeploymentService,
} from './runtime-deployment.service'
import {
    RuntimeDomainGateway,
    RuntimeDomainNotFoundError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
} from './runtime-domain-gateway.service'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const ENV_ID = '22222222-2222-4222-8222-222222222222'

const call = (
    overrides: Partial<RuntimeDomainCall> = {}
): RuntimeDomainCall => ({
    workload: {
        workloadId: 'wl_1',
        serviceId: 'svc_1',
        deploymentId: 'dep_1',
        projectId: 'prj_1',
        environment: 'production',
        organizationId: ORG_ID,
        environmentId: ENV_ID,
        node: 'node_a',
        scopes: ['identity'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req_1',
    ...overrides,
})

const deployment: RuntimeDeployment = {
    organizationId: ORG_ID,
    projectId: 'prj_1',
    environmentId: ENV_ID,
    environment: 'production',
    deploymentId: 'dep_1',
    serviceId: 'svc_1',
    node: 'node_a',
    release: 'rel_1',
    image: 'registry/image:1',
    replicas: 2,
    startedAt: '2026-01-01T00:00:00.000Z',
}

const fakeNodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

async function runWithGateway<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, fakeNodeState)
        )
    )
}

async function failWithGateway<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, fakeNodeState)
        ) as Effect.Effect<E>
    )
}

describe('RuntimeDeploymentService', () => {
    it('returns deployment metadata only when it matches the workload identity', async () => {
        const getDeployment = vi.fn(() => Effect.succeed(deployment))
        const service = new RuntimeDeploymentService.live()
        const domainCall = call()

        const result = await runWithGateway(service.get(domainCall), {
            getDeployment,
        })

        expect(getDeployment).toHaveBeenCalledWith(domainCall)
        expect(result).toEqual(deployment)
    })

    it('fails closed with a typed mismatch for every identity field', async () => {
        const service = new RuntimeDeploymentService.live()
        const mismatches: Partial<RuntimeDeployment>[] = [
            { organizationId: '33333333-3333-4333-8333-333333333333' },
            { deploymentId: 'dep_2' },
            { serviceId: 'svc_2' },
            { projectId: 'prj_2' },
            {
                environmentId: '44444444-4444-4444-8444-444444444444',
            },
            { environment: 'staging' },
            { node: 'node_b' },
        ]
        for (const override of mismatches) {
            const error = await failWithGateway(service.get(call()), {
                getDeployment: () =>
                    Effect.succeed({ ...deployment, ...override }),
            })
            expect(error).toBeInstanceOf(RuntimeDeploymentMismatchError)
            expect(error).toMatchObject({
                code: 'DEPLOYMENT_IDENTITY_MISMATCH',
                reason: 'deployment_identity_mismatch',
            })
        }

        const { organizationId: _organizationId, ...withoutOrg } =
            call().workload
        const { environmentId: _environmentId, ...withoutEnvId } =
            call().workload
        for (const badWorkload of [withoutOrg, withoutEnvId]) {
            const error = await failWithGateway(
                service.get(
                    call({
                        workload: badWorkload,
                    })
                ),
                { getDeployment: () => Effect.succeed(deployment) }
            )
            expect(error).toBeInstanceOf(RuntimeDeploymentMismatchError)
        }
    })

    it('propagates gateway errors unchanged', async () => {
        const service = new RuntimeDeploymentService.live()
        const notFound = new RuntimeDomainNotFoundError('runtime')
        const notFoundError = await failWithGateway(service.get(call()), {
            getDeployment: () => Effect.fail(notFound),
        })
        expect(notFoundError).toBe(notFound)

        const unavailable = new RuntimeDomainUnavailableError(
            'runtime',
            'domain_unavailable',
            503
        )
        const unavailableError = await failWithGateway(service.get(call()), {
            getDeployment: () => Effect.fail(unavailable),
        })
        expect(unavailableError).toBe(unavailable)
    })

    it('rejects an invalid deployment response defensively', async () => {
        const service = new RuntimeDeploymentService.live()
        const error = await failWithGateway(service.get(call()), {
            getDeployment: () =>
                Effect.succeed({ ...deployment, replicas: -1 }),
        })
        expect(error).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect(error).toMatchObject({
            code: 'DOMAIN_UNAVAILABLE',
            reason: 'invalid_response',
            target: 'runtime',
        })
    })
})
