import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    signWorkloadAssertion,
    WORKLOAD_ASSERTION_HEADER,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { FleetRuntimeAppController } from './runtime-app.controller'
import {
    FleetRuntimeAppRepository,
    type FleetRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import { FleetRuntimeAppService } from './runtime-app.service'

const SECRET = 'test-platform-secret'
const ENV_ID = '00000000-0000-4000-8000-000000000002'

const input: WorkloadAssertionInput = {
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
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
}

const controller = new FleetRuntimeAppController()

function contextWith(options: {
    token?: string
    repository?: FleetRuntimeAppRepositoryShape
}) {
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    headers.set('x-request-id', 'req_1')
    return {
        request: new Request('http://svc-fleet.test/app/v1/context', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(FleetRuntimeAppRepository, {
                    node:
                        options.repository?.node ??
                        (() => Promise.resolve(null)),
                }),
                Context.add(
                    FleetRuntimeAppService,
                    new FleetRuntimeAppService.live()
                )
            )
        ),
    }
}

describe('FleetRuntimeAppController', () => {
    it('serves the verified workload context', async () => {
        const result = await callProcedure<unknown>(
            controller.context(),
            {},
            contextWith({ token: signWorkloadAssertion(SECRET, input) })
        )
        expect(result).toMatchObject({
            service: 'fleet',
            audience: 'fleet',
            workloadId: 'wl_1',
        })
    })

    it('serves the node bound to the workload claims', async () => {
        const repository: FleetRuntimeAppRepositoryShape = {
            node: () =>
                Promise.resolve({
                    id: '22222222-2222-4222-8222-222222222222',
                    nodeId: 'node_a',
                }),
        }
        const result = await callProcedure<unknown>(
            controller.node(),
            {},
            contextWith({
                token: signWorkloadAssertion(SECRET, input),
                repository,
            })
        )
        expect(result).toEqual({
            nodeId: '22222222-2222-4222-8222-222222222222',
            organizationId: 'org_1',
            projectId: 'prj_1',
            deploymentId: 'dep_1',
            node: 'node_a',
        })
    })

    it('answers a token without the identity scope with PERMISSION_DENIED', async () => {
        const token = signWorkloadAssertion(SECRET, { ...input, scopes: [] })
        await expect(
            callProcedure(controller.node(), {}, contextWith({ token }))
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                details: { reason: 'scope_missing' },
            },
        })
    })

    it('maps a missing node to canonical NOT_FOUND', async () => {
        await expect(
            callProcedure(
                controller.node(),
                {},
                contextWith({
                    token: signWorkloadAssertion(SECRET, input),
                    repository: { node: () => Promise.resolve(null) },
                })
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                details: { reason: 'node_not_found' },
            },
        })
    })
})
