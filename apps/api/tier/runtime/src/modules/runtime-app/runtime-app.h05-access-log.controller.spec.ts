import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppAccessLogRepository,
    type RuntimeAppAccessLogRepositoryShape,
} from './runtime-app.access-log.repository'
import { RuntimeAppAccessLogService } from './runtime-app.access-log.service'
import { RuntimeAppH05AccessLogSourcesController } from './runtime-app.h05-access-log.controller'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-12-16T10:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_api',
    serviceId: 'svc_api',
    deploymentId: 'dep_api',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['identity'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
}

function fakeRepository(
    ownedHosts: string[]
): RuntimeAppAccessLogRepositoryShape {
    return {
        ownedHosts: () => Promise.resolve(ownedHosts),
        countEvents: () => Promise.resolve(0),
        listEvents: () => Promise.resolve([]),
        listSourceStates: () =>
            Promise.resolve([
                {
                    source: 'docker',
                    enabled: true,
                    lastRunAt: NOW,
                    lastSuccessAt: NOW,
                    lastError: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                },
            ]),
        countEventsBySource: () => Promise.resolve({ docker: 3 }),
    }
}

function contextWith(ownedHosts: string[]) {
    const headers = new Headers()
    headers.set(
        WORKLOAD_ASSERTION_HEADER,
        signWorkloadAssertion(SECRET, baseInput, NOW_SECONDS)
    )
    return {
        request: new Request(
            'http://runtime.test/app/v1/runtime/access-log/sources',
            { headers }
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(
                    RuntimeAppAccessLogRepository,
                    fakeRepository(ownedHosts)
                ),
                Context.add(
                    RuntimeAppAccessLogService,
                    new RuntimeAppAccessLogService.live({ now: () => NOW })
                )
            )
        ),
    }
}

describe('RuntimeAppH05AccessLogSourcesController', () => {
    it('returns honest source availability and refuses traefik without owned hosts', async () => {
        const controller = new RuntimeAppH05AccessLogSourcesController()
        const output = await callProcedure<{
            sources: { source: string; status: string; available: boolean }[]
            generatedAt: string
        }>(controller.sources(), {}, contextWith([]))
        expect(output.generatedAt).toBe(NOW.toISOString())
        expect(output.sources).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: 'traefik',
                    status: 'refused',
                    available: false,
                }),
                expect.objectContaining({
                    source: 'docker',
                    status: 'available',
                    available: true,
                    eventCount: 3,
                }),
            ])
        )
    })
})
