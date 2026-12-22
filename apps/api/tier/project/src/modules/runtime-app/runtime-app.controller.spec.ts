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

import { ProjectRuntimeAppController } from './runtime-app.controller'
import {
    ProjectRuntimeAppRepository,
    type ProjectRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import { ProjectRuntimeAppService } from './runtime-app.service'

const SECRET = 'test-platform-secret'
const ENV_ID = '00000000-0000-4000-8000-000000000002'

const input: WorkloadAssertionInput = {
    aud: 'project',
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

const controller = new ProjectRuntimeAppController()

function contextWith(options: {
    token?: string
    repository?: ProjectRuntimeAppRepositoryShape
}) {
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    headers.set('x-request-id', 'req_1')
    return {
        request: new Request('http://svc-project.test/app/v1/context', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(ProjectRuntimeAppRepository, {
                    environment:
                        options.repository?.environment ??
                        (() => Promise.resolve(null)),
                }),
                Context.add(
                    ProjectRuntimeAppService,
                    new ProjectRuntimeAppService.live()
                )
            )
        ),
    }
}

describe('ProjectRuntimeAppController', () => {
    it('serves the verified workload context', async () => {
        const result = await callProcedure<unknown>(
            controller.context(),
            {},
            contextWith({ token: signWorkloadAssertion(SECRET, input) })
        )
        expect(result).toMatchObject({
            service: 'project',
            audience: 'project',
            organizationId: 'org_1',
            projectId: 'prj_1',
            environmentId: ENV_ID,
            workloadId: 'wl_1',
        })
    })

    it('serves the environment only after the identity scope check', async () => {
        const repository: ProjectRuntimeAppRepositoryShape = {
            environment: () =>
                Promise.resolve({
                    id: ENV_ID,
                    organizationId: 'org_1',
                    projectId: 'prj_1',
                    name: 'Production',
                    slug: 'production',
                }),
        }
        const result = await callProcedure<unknown>(
            controller.environment(),
            {},
            contextWith({
                token: signWorkloadAssertion(SECRET, input),
                repository,
            })
        )
        expect(result).toEqual({
            organizationId: 'org_1',
            projectId: 'prj_1',
            environmentId: ENV_ID,
            name: 'Production',
            slug: 'production',
        })
    })

    it('answers a missing assertion with canonical UNAUTHENTICATED', async () => {
        await expect(
            callProcedure(controller.context(), {}, contextWith({}))
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                code: 'UNAUTHENTICATED',
                orpcCode: 'UNAUTHENTICATED',
                details: { reason: 'WORKLOAD_ASSERTION_MISSING' },
            },
        })
    })

    it('answers a token without the identity scope with PERMISSION_DENIED', async () => {
        const token = signWorkloadAssertion(SECRET, { ...input, scopes: [] })
        await expect(
            callProcedure(controller.environment(), {}, contextWith({ token }))
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                details: { reason: 'scope_missing' },
            },
        })
    })

    it('maps a missing row to canonical NOT_FOUND', async () => {
        await expect(
            callProcedure(
                controller.environment(),
                {},
                contextWith({
                    token: signWorkloadAssertion(SECRET, input),
                    repository: { environment: () => Promise.resolve(null) },
                })
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                orpcCode: 'NOT_FOUND',
                details: { reason: 'environment_not_found' },
            },
        })
    })

    it('maps a repository failure to canonical UNAVAILABLE', async () => {
        await expect(
            callProcedure(
                controller.environment(),
                {},
                contextWith({
                    token: signWorkloadAssertion(SECRET, input),
                    repository: {
                        environment: () => Promise.reject(new Error('db down')),
                    },
                })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                orpcCode: 'UNAVAILABLE',
                details: { reason: 'domain_unavailable' },
            },
        })
    })
})
