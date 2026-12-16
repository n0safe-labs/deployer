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

import { IdentityRuntimeAppController } from './runtime-app.controller'
import {
    IdentityRuntimeAppRepository,
    type IdentityRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import { IdentityRuntimeAppService } from './runtime-app.service'

const SECRET = 'test-platform-secret'
const ENV_ID = '00000000-0000-4000-8000-000000000002'

const input: WorkloadAssertionInput = {
    aud: 'identity',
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

const controller = new IdentityRuntimeAppController()

function contextWith(options: {
    token?: string
    repository?: IdentityRuntimeAppRepositoryShape
}) {
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    headers.set('x-request-id', 'req_1')
    return {
        request: new Request('http://svc-identity.test/app/v1/context', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(IdentityRuntimeAppRepository, {
                    organization:
                        options.repository?.organization ??
                        (() => Promise.resolve(null)),
                }),
                Context.add(
                    IdentityRuntimeAppService,
                    new IdentityRuntimeAppService.live()
                )
            )
        ),
    }
}

describe('IdentityRuntimeAppController', () => {
    it('serves the verified workload context', async () => {
        const result = await callProcedure<unknown>(
            controller.context(),
            {},
            contextWith({ token: signWorkloadAssertion(SECRET, input) })
        )
        expect(result).toMatchObject({
            service: 'identity',
            audience: 'identity',
            workloadId: 'wl_1',
        })
    })

    it('serves the organization referenced by the claims', async () => {
        const repository: IdentityRuntimeAppRepositoryShape = {
            organization: () =>
                Promise.resolve({
                    id: 'org_1',
                    name: 'Organization One',
                }),
        }
        const result = await callProcedure<unknown>(
            controller.organization(),
            {},
            contextWith({
                token: signWorkloadAssertion(SECRET, input),
                repository,
            })
        )
        expect(result).toEqual({
            organizationId: 'org_1',
            name: 'Organization One',
        })
    })

    it('answers a missing assertion with canonical UNAUTHENTICATED', async () => {
        await expect(
            callProcedure(controller.context(), {}, contextWith({}))
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                details: { reason: 'WORKLOAD_ASSERTION_MISSING' },
            },
        })
    })

    it('maps a missing organization to canonical NOT_FOUND', async () => {
        await expect(
            callProcedure(
                controller.organization(),
                {},
                contextWith({
                    token: signWorkloadAssertion(SECRET, input),
                    repository: {
                        organization: () => Promise.resolve(null),
                    },
                })
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                details: { reason: 'organization_not_found' },
            },
        })
    })
})
