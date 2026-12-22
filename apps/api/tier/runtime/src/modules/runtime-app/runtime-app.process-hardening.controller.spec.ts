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

import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    makeFakeCosignEnforcePort,
    makeFakeEgressDefaultDenyPort,
    makeFakeEngine,
    makeFakeProcessApprovalPort,
    makeMemoryG04Repository,
    testClaims,
    type FakeEngine,
    type MemoryG04Repository,
} from './runtime-app.g04.test-helpers'
import {
    RuntimeAppProcessPolicyRepository,
    makeMemoryProcessPolicyRepository,
    type MemoryProcessPolicyRepository,
} from './runtime-app.process-policy.repository'
import { RuntimeAppCosignEnforcePort } from './runtime-app.process-cosign.port'
import { RuntimeAppEgressDefaultDenyPort } from './runtime-app.process-egress.port'
import { RuntimeAppProcessApprovalPort } from './runtime-app.process-approval.port'
import { RuntimeAppProcessesController } from './runtime-app.processes.controller'
import { RuntimeAppProcessesService } from './runtime-app.processes.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-05T00:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const baseInput: WorkloadAssertionInput = (() => {
    const claims = testClaims()
    return {
        aud: claims.aud,
        sub: claims.sub,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        node: claims.node,
        projectId: claims.projectId,
        organizationId: claims.organizationId,
        environment: claims.environment,
        environmentId: claims.environmentId,
        scopes: claims.scopes,
        jti: claims.jti,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
    }
})()

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function makeContext(
    options: {
        readonly scopes?: readonly string[]
        readonly repo?: MemoryG04Repository
        readonly engine?: FakeEngine
        readonly policyRepo?: MemoryProcessPolicyRepository | null
    } = {}
) {
    const repo = options.repo ?? makeMemoryG04Repository()
    const engine = options.engine ?? makeFakeEngine()
    const policyRepo =
        options.policyRepo === undefined
            ? makeMemoryProcessPolicyRepository({ now: () => NOW })
            : options.policyRepo
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => NOW,
    }
    const headers = new Headers()
    headers.set(
        WORKLOAD_ASSERTION_HEADER,
        token(
            options.scopes === undefined
                ? {}
                : { scopes: options.scopes as WorkloadAssertionInput['scopes'] }
        )
    )
    let ctx = Context.empty().pipe(
        Context.add(PlatformSecret, {
            get: () => Effect.succeed(SECRET),
            accepted: () => Effect.succeed([SECRET]),
        }),
        Context.add(RuntimeAppG04Repository, repo),
        Context.add(ProcessEnginePort, engine),
        Context.add(RuntimeAppG04Config, config),
        Context.add(
            RuntimeAppCosignEnforcePort,
            makeFakeCosignEnforcePort().shape
        ),
        Context.add(
            RuntimeAppEgressDefaultDenyPort,
            makeFakeEgressDefaultDenyPort().shape
        ),
        Context.add(
            RuntimeAppProcessApprovalPort,
            makeFakeProcessApprovalPort().shape
        ),
        Context.add(
            RuntimeAppProcessesService,
            new RuntimeAppProcessesService.live({ now: () => NOW })
        )
    )
    if (policyRepo !== null) {
        ctx = ctx.pipe(
            Context.add(RuntimeAppProcessPolicyRepository, policyRepo)
        )
    }
    return {
        context: {
            request: new Request('http://svc-runtime.test/app/v1/runtime', {
                headers,
            }),
            ...effectContext(ctx),
        },
        repo,
        engine,
        policyRepo,
    }
}

const controller = new RuntimeAppProcessesController()

describe('H02 process hardening controllers', () => {
    it('serves policy get/update, start and signal with scopes, typed details and audit', async () => {
        const { context, policyRepo, repo } = makeContext()
        const initial = await callProcedure<{
            maxChildren: number
            runAsUid: number
            revision: number
        }>(controller.processesPolicyGet(), {}, context)
        expect(initial).toMatchObject({
            maxChildren: 8,
            runAsUid: 1000,
            revision: 1,
        })

        const updated = await callProcedure<{
            maxChildren: number
            runAsUid: number
            revision: number
        }>(
            controller.processesPolicyUpdate(),
            { maxChildren: 4, runAsUid: 2000, runAsGid: 2000 },
            context
        )
        expect(updated).toMatchObject({
            maxChildren: 4,
            runAsUid: 2000,
            revision: 2,
        })

        const weakening = await callProcedure(
            controller.processesPolicyUpdate(),
            { privileged: true },
            context
        ).catch((error: unknown) => error)
        expect(weakening).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'hardening_policy_weakening_forbidden',
                details: {
                    field: 'privileged',
                    dependency: 'process-policy',
                    manualPath:
                        'Operator → Runtime → workload process policy (hardening must stay non-root/non-privileged/read-only/no-new-privileges/seccomp RuntimeDefault/cap drop ALL)',
                },
            },
        })

        const dropRequired = await callProcedure(
            controller.processesPolicyUpdate(),
            { capabilitiesDrop: ['NET_RAW'] },
            context
        ).catch((error: unknown) => error)
        expect(dropRequired).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'capabilities_drop_required',
                details: { field: 'capabilitiesDrop' },
            },
        })

        const stale = await callProcedure(
            controller.processesPolicyUpdate(),
            { maxChildren: 5, revision: 1 },
            context
        ).catch((error: unknown) => error)
        expect(stale).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'row_version_conflict' },
        })

        const created = await callProcedure<{ id: string; status: string }>(
            controller.processesCreate(),
            {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            },
            context
        )
        expect(created.status).toBe('running')
        await callProcedure(
            controller.processesStop(),
            { params: { processId: created.id } },
            context
        )
        const started = await callProcedure<{ status: string }>(
            controller.processesStart(),
            { params: { processId: created.id } },
            context
        )
        expect(started.status).toBe('running')

        const signal = await callProcedure<{
            status: string
            containerId: string | null
            health?: { status: string; source: string; reason: string | null }
        }>(
            controller.processesSignal(),
            {
                params: { processId: created.id },
                body: { signal: 'SIGTERM' },
            },
            context
        )
        expect(signal.status).toBe('stopped')
        expect(signal.containerId).toBeNull()
        expect(signal.health).toMatchObject({
            status: 'unknown',
            source: 'none',
            reason: 'not_running',
        })

        const missing = await callProcedure(
            controller.processesStart(),
            { params: { processId: '77777777-7777-4777-8777-777777777777' } },
            context
        ).catch((error: unknown) => error)
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'process_not_found' },
        })

        expect(
            policyRepo?.state.audits.some(
                (audit) => audit.action === 'processes.policy.update'
            )
        ).toBe(true)
        expect(
            repo.state.audits.some(
                (audit) => audit.action === 'processes.signal'
            )
        ).toBe(true)
    })

    it('enforces scopes for new routes and returns typed store unavailable without policy repository', async () => {
        const readOnly = makeContext({ scopes: ['processes.read'] })
        await expect(
            callProcedure(controller.processesPolicyGet(), {}, readOnly.context)
        ).resolves.toMatchObject({ revision: 1 })
        for (const call of [
            () =>
                callProcedure(
                    controller.processesPolicyUpdate(),
                    { maxChildren: 2 },
                    readOnly.context
                ),
            () =>
                callProcedure(
                    controller.processesStart(),
                    {
                        params: {
                            processId: '00000000-0000-4000-8000-0000000000f1',
                        },
                    },
                    readOnly.context
                ),
            () =>
                callProcedure(
                    controller.processesSignal(),
                    {
                        params: {
                            processId: '00000000-0000-4000-8000-0000000000f1',
                        },
                        body: { signal: 'SIGTERM' },
                    },
                    readOnly.context
                ),
        ]) {
            const denied = await call().catch((error: unknown) => error)
            expect(denied).toMatchObject({
                code: 'PERMISSION_DENIED',
                data: { statusCode: 403, details: { reason: 'scope_missing' } },
            })
        }

        const noStore = makeContext({ policyRepo: null })
        const unavailable = await callProcedure(
            controller.processesPolicyGet(),
            {},
            noStore.context
        ).catch((error: unknown) => error)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'runtime_store_unavailable' },
        })
    })
})
