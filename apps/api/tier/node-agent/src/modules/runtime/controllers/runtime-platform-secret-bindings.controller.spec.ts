import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainGateway,
    RuntimeDomainPreconditionError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
} from '../services/runtime-domain-gateway.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import {
    RuntimePlatformSecretBindingsInvalidArgumentError,
    RuntimePlatformSecretBindingsService,
} from '../services/runtime-platform-secret-bindings.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimePlatformSecretBindingsController } from './runtime-platform-secret-bindings.controller'

const NOW = '2026-01-02T00:00:00.000Z'
const BINDING_ID = '00000000-0000-4000-8000-000000000010'
const SECRET_ID = '00000000-0000-4000-8000-000000000030'
const VERSION_ID = '00000000-0000-4000-8000-000000000041'
const LEASE_ID = '00000000-0000-4000-8000-000000000051'
const VALUE = 'runtime-binding-secret-value'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: '00000000-0000-4000-8000-000000000004',
    deploymentId: 'dep-1',
    projectId: '00000000-0000-4000-8000-000000000002',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000003',
    node: 'node-a',
    scopes: ['secrets.metadata', 'secrets.read'],
    expiresAt: 4_102_444_800_000,
}

const BINDING = {
    id: BINDING_ID,
    organizationId: PRINCIPAL.organizationId,
    projectId: PRINCIPAL.projectId,
    environmentId: PRINCIPAL.environmentId,
    environment: 'production',
    serviceId: PRINCIPAL.serviceId,
    deploymentId: 'dep-1',
    workloadId: null,
    grantId: '00000000-0000-4000-8000-000000000020',
    platformSecretId: SECRET_ID,
    platformSecretKey: 'DATABASE_URL',
    versionMode: 'pinned' as const,
    pinnedVersion: 2,
    status: 'active' as const,
    expiresAt: null,
    rotatedAt: null,
    revision: 1,
    createdBy: 'admin',
    createdAt: NOW,
    updatedAt: NOW,
}

const RESOLVED = {
    bindingId: BINDING_ID,
    ref: 'platform-secret:DATABASE_URL',
    secretKind: 'secret' as const,
    value: VALUE,
    platformSecretId: SECRET_ID,
    platformSecretKey: 'DATABASE_URL',
    version: 2,
    versionId: VERSION_ID,
    lease: {
        id: LEASE_ID,
        action: 'read' as const,
        status: 'used' as const,
        issuedAt: NOW,
        expiresAt: '2026-01-02T00:05:00.000Z',
        revokedAt: null,
        usedAt: NOW,
    },
    resolvedAt: NOW,
}

const PROOF = {
    proof: 'v1.00000000-0000-4000-8000-000000000060.0123456789abcdef0123456789abcdef.signature-value',
    proofId: '00000000-0000-4000-8000-000000000060',
    nonce: '0123456789abcdef0123456789abcdef',
    action: 'secret.resolve' as const,
    resourceRef: BINDING_ID,
    issuedAt: NOW,
    expiresAt: '2026-01-02T00:01:00.000Z',
}

type GatewayOptions = {
    readonly path: string
    readonly method?: 'GET' | 'POST' | 'DELETE'
    readonly scopes: readonly string[]
    readonly body?: unknown
    readonly query?: Readonly<Record<string, unknown>>
}

function makeWorld(
    options: {
        readonly scopes?: readonly string[]
        readonly features?: readonly string[]
        readonly gateway?: (
            options: GatewayOptions
        ) => Effect.Effect<unknown, unknown>
        readonly headers?: Record<string, string>
    } = {}
) {
    const calls: {
        call: RuntimeDomainCall
        target: string
        options: GatewayOptions
    }[] = []
    const gateway = {
        requestDomainJson: vi.fn(
            (
                call: RuntimeDomainCall,
                target: string,
                requestOptions: GatewayOptions
            ) => {
                calls.push({ call, target, options: requestOptions })
                if (options.gateway !== undefined) {
                    return options.gateway(requestOptions)
                }
                if (requestOptions.path === '/app/v1/runtime/secret-bindings') {
                    return Effect.succeed({
                        bindings: [BINDING],
                        nextCursor: null,
                        generatedAt: NOW,
                    })
                }
                if (
                    requestOptions.path ===
                    '/app/v1/runtime/secret-bindings/resolve'
                ) {
                    return Effect.succeed(RESOLVED)
                }
                return Effect.succeed(PROOF)
            }
        ),
    } as unknown as RuntimeDomainGatewayShape
    const idempotencyRuns: unknown[] = []
    const idempotency = {
        run: vi.fn(
            (
                input: unknown,
                execute: () => Effect.Effect<unknown, unknown, unknown>
            ) => {
                idempotencyRuns.push(input)
                return execute().pipe(
                    Effect.map((value) => ({
                        value,
                        status: 200,
                        replayed: false,
                        originalRequestId: 'req-1',
                    }))
                )
            }
        ),
    }
    const runtime = {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: options.features ?? ['secrets'],
            }),
    } as unknown as RuntimeServiceShape
    const service = new RuntimePlatformSecretBindingsService.live()
    const context = {
        'effect/context': Context.make(RuntimeService, runtime).pipe(
            Context.add(RuntimePlatformSecretBindingsService, service),
            Context.add(RuntimeDomainGateway, gateway),
            Context.add(RuntimeIdempotencyService, idempotency as never),
            Context.add(NodeState, {} as never)
        ),
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? PRINCIPAL.scopes,
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
    return { gateway, calls, idempotency, idempotencyRuns, context, service }
}

const controller = new RuntimePlatformSecretBindingsController()

describe('RuntimePlatformSecretBindingsController', () => {
    it('enforces scopes and the secrets feature gate before calling the gateway', async () => {
        const denied = makeWorld({ scopes: ['identity'] })
        const calls = [
            () =>
                callProcedure(
                    controller.secretBindingsList(),
                    { query: {} },
                    denied.context
                ),
            () =>
                callProcedure(
                    controller.secretBindingResolve(),
                    { bindingId: BINDING_ID, stepUpProof: 'proof' },
                    denied.context
                ),
            () =>
                callProcedure(
                    controller.stepUpIssue(),
                    { action: 'secret.resolve', resourceRef: BINDING_ID },
                    denied.context
                ),
        ]
        for (const call of calls) {
            await expect(call()).rejects.toMatchObject({
                code: 'PERMISSION_DENIED',
                data: { statusCode: 403 },
            })
        }
        expect(denied.calls).toHaveLength(0)

        const featureOff = makeWorld({ features: ['identity'] })
        await expect(
            callProcedure(
                controller.secretBindingsList(),
                { query: {} },
                featureOff.context
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'secrets' } },
        })
        expect(featureOff.calls).toHaveLength(0)
    })

    it('lists bindings through the runtime domain gateway', async () => {
        const world = makeWorld()
        const result = await callProcedure<{
            bindings: { id: string }[]
            nextCursor: string | null
        }>(
            controller.secretBindingsList(),
            { query: { limit: 10, status: 'active' } },
            world.context
        )
        expect(result.bindings).toHaveLength(1)
        expect(result.bindings[0]?.id).toBe(BINDING_ID)
        expect(world.calls).toHaveLength(1)
        expect(world.calls[0]).toMatchObject({
            target: 'runtime',
            options: {
                path: '/app/v1/runtime/secret-bindings',
                scopes: ['secrets.metadata'],
                query: { limit: 10, status: 'active' },
            },
        })
    })

    it('resolves with a non-persisted idempotency record and never stores the secret value', async () => {
        const world = makeWorld({
            headers: { 'idempotency-key': 'idem-resolve-1' },
        })
        const result = await callProcedure<typeof RESOLVED>(
            controller.secretBindingResolve(),
            { bindingId: BINDING_ID, stepUpProof: PROOF.proof },
            world.context
        )
        expect(result).toEqual(RESOLVED)
        expect(world.calls).toHaveLength(1)
        expect(world.calls[0]).toMatchObject({
            target: 'runtime',
            options: {
                path: '/app/v1/runtime/secret-bindings/resolve',
                method: 'POST',
                scopes: ['secrets.read'],
                body: {
                    bindingId: BINDING_ID,
                    stepUpProof: PROOF.proof,
                },
            },
        })
        expect(world.idempotencyRuns).toHaveLength(1)
        expect(world.idempotencyRuns[0]).toMatchObject({
            workload: {
                workloadId: PRINCIPAL.workloadId,
                deploymentId: PRINCIPAL.deploymentId,
            },
            procedure: 'secretBindings.resolve',
            key: 'idem-resolve-1',
            requestId: 'req-1',
            persistResponse: false,
        })
        expect(JSON.stringify(world.idempotencyRuns)).not.toContain(VALUE)
    })

    it('gates step-up issue scope by action and validates the body first', async () => {
        const bindWithoutWrite = makeWorld({
            scopes: ['secrets.metadata', 'secrets.read'],
        })
        const denied = await callProcedure(
            controller.stepUpIssue(),
            { action: 'secret.bind', resourceRef: BINDING_ID },
            bindWithoutWrite.context
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                details: { reason: 'scope_missing' },
            },
        })
        expect(JSON.stringify(denied)).toContain('secrets.write')
        expect(bindWithoutWrite.calls).toHaveLength(0)

        const bindWithWrite = makeWorld({ scopes: ['secrets.write'] })
        const bindProof = await callProcedure<typeof PROOF>(
            controller.stepUpIssue(),
            { action: 'secret.bind', resourceRef: BINDING_ID },
            bindWithWrite.context
        )
        expect(bindProof).toEqual(PROOF)
        expect(bindWithWrite.calls).toHaveLength(1)
        expect(bindWithWrite.calls[0]).toMatchObject({
            target: 'runtime',
            options: {
                path: '/app/v1/runtime/secrets/step-up',
                method: 'POST',
                scopes: ['secrets.write'],
            },
        })

        const readOnly = makeWorld({ scopes: ['secrets.read'] })
        await callProcedure<typeof PROOF>(
            controller.stepUpIssue(),
            { action: 'secret.resolve', resourceRef: BINDING_ID },
            readOnly.context
        )
        expect(readOnly.calls[0]).toMatchObject({
            options: { scopes: ['secrets.read'] },
        })
    })

    it('issues step-up proofs with a non-persisted idempotency record', async () => {
        const world = makeWorld({
            headers: { 'idempotency-key': 'idem-stepup-1' },
        })
        const proof = await callProcedure<typeof PROOF>(
            controller.stepUpIssue(),
            { action: 'secret.resolve', resourceRef: BINDING_ID },
            world.context
        )
        expect(proof).toEqual(PROOF)
        expect(world.calls[0]).toMatchObject({
            target: 'runtime',
            options: {
                path: '/app/v1/runtime/secrets/step-up',
                method: 'POST',
                scopes: ['secrets.read'],
                body: { action: 'secret.resolve', resourceRef: BINDING_ID },
            },
        })
        expect(world.idempotencyRuns[0]).toMatchObject({
            procedure: 'stepUp.issue',
            key: 'idem-stepup-1',
            persistResponse: false,
        })
        expect(JSON.stringify(world.idempotencyRuns)).not.toContain(PROOF.proof)
    })

    it('validates service input and maps domain errors to canonical runtime errors', async () => {
        const world = makeWorld()
        const call: RuntimeDomainCall = {
            workload: PRINCIPAL,
            requestId: 'req-1',
            traceparent: null,
        }
        const directContext = Context.empty().pipe(
            Context.add(RuntimeDomainGateway, {} as never),
            Context.add(NodeState, {} as never)
        )
        const steps = await Promise.all([
            Effect.runPromiseExit(
                Effect.provide(
                    world.service.list(call, { limit: 999 }),
                    directContext
                )
            ),
            Effect.runPromiseExit(
                Effect.provide(
                    world.service.resolve(call, { bindingId: BINDING_ID }),
                    directContext
                )
            ),
            Effect.runPromiseExit(
                Effect.provide(
                    world.service.issueStepUp(call, {
                        action: 'secret.delete',
                        resourceRef: BINDING_ID,
                    }),
                    directContext
                )
            ),
        ])
        expect(steps.every((exit) => exit._tag === 'Failure')).toBe(true)
        const first = steps[0]
        if (first._tag === 'Failure') {
            const error = first.cause
            expect(JSON.stringify(error)).toContain(
                'RuntimePlatformSecretBindingsInvalidArgumentError'
            )
        }
        expect(
            new RuntimePlatformSecretBindingsInvalidArgumentError(
                'invalid_query',
                'bad'
            )
        ).toMatchObject({ code: 'INVALID_ARGUMENT', reason: 'invalid_query' })

        const preconditionWorld = makeWorld({
            gateway: () =>
                Effect.fail(
                    new RuntimeDomainPreconditionError(
                        'runtime',
                        'platform_secret_rotated',
                        { dependency: 'platform-secret-binding' }
                    )
                ),
        })
        const failure = await callProcedure(
            controller.secretBindingResolve(),
            { bindingId: BINDING_ID, stepUpProof: PROOF.proof },
            preconditionWorld.context
        ).catch((error: unknown) => error)
        expect(failure).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'platform_secret_rotated',
                details: { dependency: 'platform-secret-binding' },
            },
        })
    })
})
